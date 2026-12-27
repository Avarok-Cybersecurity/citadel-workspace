//! This member's copy of a shared folder, in a [`Kv`]: one record per standing version and its
//! contents in chunks under the version's id. Contents go first and the record commits them, so a
//! cut-off leaves the copy as it was; what a newer version replaced goes last, and what a cut-off
//! left of it goes at the next open.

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

    /// Removes the records and contents of versions that do not stand.
    pub async fn sweep(&self, tree: &Tree) -> Result<()> {
        let standing: BTreeSet<Id> = tree.all().map(|(id, _)| *id).collect();
        let records: BTreeSet<String> = standing.iter().map(|id| self.record(id)).collect();
        let contents: BTreeSet<String> = standing.iter().map(|id| self.contents(id)).collect();
        for key in all_keys(&self.kv, &self.at).await? {
            let of = key.rsplit_once('/').map_or("", |(of, _)| of);
            if !records.contains(&key) && !contents.contains(of) {
                self.kv.delete(&key).await?;
            }
        }
        Ok(())
    }

    pub async fn put_contents(&self, id: &Id, bytes: &[u8]) -> Result<()> {
        blob::put(&self.kv, &self.contents(id), bytes).await
    }

    pub async fn commit(&self, version: &Version) -> Result<()> {
        self.kv
            .set(&self.record(&version.id()), encode(version))
            .await
    }

    pub async fn get_contents(&self, version: &Version) -> Result<Vec<u8>> {
        match version.content() {
            Some((sha, len)) => blob::get(&self.kv, &self.contents(&version.id()), len, &sha).await,
            None => Ok(Vec::new()),
        }
    }

    pub async fn drop_contents(&self, version: &Version) -> Result<()> {
        let len = version.content().map_or(0, |(_, len)| len);
        blob::delete(&self.kv, &self.contents(&version.id()), len).await
    }

    pub async fn remove(&self, version: &Version) -> Result<()> {
        self.kv.delete(&self.record(&version.id())).await?;
        self.drop_contents(version).await
    }
}
