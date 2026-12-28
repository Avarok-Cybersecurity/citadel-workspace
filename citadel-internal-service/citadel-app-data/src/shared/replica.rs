//! This member's copy of a shared folder, in a [`Kv`]: one record per standing version and its
//! contents in chunks under the version's id. Contents go first and the record commits them, so a
//! cut-off leaves the copy as it was; what a newer version replaced goes last. Contents without a
//! record are a cut-off's, or another window's that is about to write the record: nothing here
//! can tell, so they are [`Replica::clear`]ed later, in the way [`crate::blob`] makes safe.

use super::version::{Id, Tree, Version};
use crate::blob;
use crate::fs::{all_keys, Kv};
use citadel_app_sdk_types::{decode, encode};
use std::collections::BTreeSet;
use std::io::Result;

#[derive(Clone, Debug)]
pub(crate) struct Replica<K> {
    kv: K,
    at: String,
}

impl<K: Kv> Replica<K> {
    pub fn new(kv: K, name: &str) -> Replica<K> {
        Replica {
            kv,
            at: format!("sh/{name}/"),
        }
    }

    fn record(&self, id: &Id) -> String {
        format!("{}v/{}", self.at, blob::hex(&id.0))
    }

    fn contents(&self, id: &Id) -> String {
        format!("{}c/{}", self.at, blob::hex(&id.0))
    }

    /// Every record `tree` does not have.
    pub async fn read_into(&self, tree: &Tree) -> Result<Vec<Version>> {
        let have: BTreeSet<String> = tree.all().map(|(id, _)| self.record(id)).collect();
        let mut found = Vec::new();
        for key in all_keys(&self.kv, &format!("{}v/", self.at)).await? {
            if have.contains(&key) {
                continue;
            }
            // A record another window removed since the listing has a newer one in its place.
            let version = self
                .kv
                .get(&key)
                .await?
                .and_then(|b| decode::<Version>(&b).ok());
            found.extend(version.filter(|v| self.record(&v.id()) == key));
        }
        Ok(found)
    }

    /// The ids of contents no record names. Contents are listed before records, so those whose
    /// record is written meanwhile are not among them.
    pub async fn unnamed(&self) -> Result<Vec<String>> {
        let contents = all_keys(&self.kv, &format!("{}c/", self.at)).await?;
        let records = all_keys(&self.kv, &format!("{}v/", self.at)).await?;
        let records: BTreeSet<&str> = records.iter().filter_map(|k| last(k)).collect();
        let ids = contents.iter().filter_map(|k| last(k.rsplit_once('/')?.0));
        let ids: BTreeSet<&str> = ids.filter(|id| !records.contains(id)).collect();
        Ok(ids.into_iter().map(str::to_owned).collect())
    }

    /// Removes the contents under `id` if there still is no record of it.
    pub async fn clear(&self, id: &str) -> Result<()> {
        let keys = all_keys(&self.kv, &format!("{}c/{id}/", self.at)).await?;
        let record = format!("{}v/{id}", self.at);
        let named = || async { Ok(self.kv.get(&record).await?.is_some()) };
        blob::release(&self.kv, keys, named).await
    }

    /// Adds a version, whole or not at all.
    pub async fn add(&self, version: &Version, contents: Option<&[u8]>) -> Result<()> {
        let id = version.id();
        let (record, bytes) = (self.record(&id), contents.unwrap_or_default());
        let mut written = blob::put(&self.kv, &self.contents(&id), bytes).await;
        if written.is_ok() {
            written = self.kv.set(&record, encode(version)).await;
        }
        if let Err(refused) = written {
            self.clear(&blob::hex(&id.0)).await?;
            return Err(refused);
        }
        if let Err(refused) = blob::settle(&self.kv, &self.contents(&id), bytes).await {
            self.remove(version).await?;
            return Err(refused);
        }
        Ok(())
    }

    pub async fn get_contents(&self, version: &Version) -> Result<Vec<u8>> {
        match version.content() {
            Some((sha, len)) => blob::get(&self.kv, &self.contents(&version.id()), len, &sha).await,
            None => Ok(Vec::new()),
        }
    }

    /// Removes a version another one in the store has replaced.
    pub async fn remove(&self, version: &Version) -> Result<()> {
        let id = version.id();
        self.kv.delete(&self.record(&id)).await?;
        let len = version.content().map_or(0, |(_, len)| len);
        for key in blob::keys(&self.contents(&id), len) {
            self.kv.delete(&key).await?;
        }
        Ok(())
    }
}

fn last(key: &str) -> Option<&str> {
    key.rsplit_once('/').map(|(_, last)| last)
}
