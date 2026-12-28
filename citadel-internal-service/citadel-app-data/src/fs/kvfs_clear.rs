//! How [`super::KvFs`] removes contents nothing names, with other windows writing meanwhile: in
//! the way [`crate::blob`] makes safe.

use super::kv::{all_keys, Kv};
use super::kvfs::KvFs;
use super::kvfs_record::{Body, Record, CHUNKS, ENTRIES};
use crate::blob;
use citadel_app_sdk_types::decode;
use std::collections::BTreeSet;
use std::io::Result;
use std::path::Path;

impl<K: Kv> KvFs<K> {
    pub(super) async fn drop_body(&self, path: &Path, record: &Record) -> Result<()> {
        match &record.body {
            Body::Inline(_) => Ok(()),
            Body::Chunks { id } => self.drop_chunks(path, id, record.len as usize).await,
        }
    }

    /// Removes chunks unless the file at `path` is made of them.
    pub(super) async fn drop_chunks(&self, path: &Path, id: &str, len: usize) -> Result<()> {
        let named = || async {
            let body = self.record(path).await?.map(|r| r.body);
            Ok(matches!(body, Some(Body::Chunks { id: now }) if now == id))
        };
        blob::release(&self.kv, blob::keys(id, len), named).await
    }

    /// The ids every file's record names.
    async fn named(&self) -> Result<BTreeSet<String>> {
        let mut named = BTreeSet::new();
        for key in all_keys(&self.kv, ENTRIES).await? {
            if key.ends_with('/') {
                continue;
            }
            let record = self.kv.get(&key).await?;
            let record = record.and_then(|b| decode::<Record>(&b).ok());
            if let Some(Body::Chunks { id }) = record.map(|r| r.body) {
                named.insert(id);
            }
        }
        Ok(named)
    }

    /// Removes what writes cut off part-way left behind; answers how many pieces. A file that
    /// another window is writing meanwhile stays whole.
    pub async fn reclaim(&self) -> Result<usize> {
        let pieces = all_keys(&self.kv, CHUNKS).await?;
        let id = |key: &str| key.rsplit_once('/').map_or(key, |(id, _)| id).to_owned();
        let named = self.named().await?;
        let mut removed = Vec::new();
        for key in pieces.into_iter().filter(|key| !named.contains(&id(key))) {
            if let Some(chunk) = self.kv.get(&key).await? {
                self.kv.delete(&key).await?;
                removed.push((key, chunk));
            }
        }
        if removed.is_empty() {
            return Ok(0);
        }
        let named = self.named().await?;
        let mut count = 0;
        for (key, chunk) in removed {
            if named.contains(&id(&key)) {
                self.kv.set(&key, chunk).await?;
            } else {
                count += 1;
            }
        }
        Ok(count)
    }
}
