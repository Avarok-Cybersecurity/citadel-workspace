//! A folder kept in a [`Kv`]: an app's private files.
//!
//! One key per entry, `fs/<directory>//<name>` for a file and the same with a trailing `/` for a
//! directory, so a directory's children are one prefix and a file changes with one atomic write.
//! A file's record holds small contents itself; larger ones are chunks written first, under an id
//! no other version uses, and named by the record. So a write that is cut off leaves the old file
//! and, at worst, chunks nothing names, which [`KvFs::reclaim`] removes.

use super::backend::{Backend, Create};
use super::kv::{all_keys, Kv};
use super::kvfs_record::{
    chunk_id, dir_key, file_key, is_root, Body, Record, CHUNKS, ENTRIES, INLINE_BYTES,
    MAX_KEY_BYTES,
};
use super::meta::{FileType, Metadata};
use super::path::sandboxed;
use super::tree::fail;
use crate::blob::{self, Sha};
use citadel_app_sdk_types::{decode, encode, Bytes};
use std::collections::BTreeSet;
use std::ffi::OsString;
use std::io::{ErrorKind, Result};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default)]
pub struct KvFs<K> {
    kv: K,
}

impl<K: Kv> KvFs<K> {
    pub fn new(kv: K) -> KvFs<K> {
        KvFs { kv }
    }

    async fn record(&self, path: &Path) -> Result<Option<Record>> {
        if is_root(path) {
            return Ok(None);
        }
        let Some(bytes) = self.kv.get(&file_key(path)).await? else {
            return Ok(None);
        };
        let damaged = |_| fail(ErrorKind::InvalidData, path, "the file's record is damaged");
        decode(&bytes).map(Some).map_err(damaged)
    }

    async fn is_dir(&self, path: &Path) -> Result<bool> {
        Ok(is_root(path) || self.kv.get(&dir_key(path)).await?.is_some())
    }

    async fn check_parent(&self, path: &Path) -> Result<()> {
        let parent = path.parent().unwrap_or(Path::new(""));
        if self.is_dir(parent).await? {
            return Ok(());
        }
        Err(match self.record(parent).await? {
            Some(_) => fail(ErrorKind::NotADirectory, parent, "is a file"),
            None => fail(ErrorKind::NotFound, parent, "no such directory"),
        })
    }

    async fn missing(&self, path: &Path) -> std::io::Error {
        match self.is_dir(path).await {
            Ok(true) => fail(ErrorKind::IsADirectory, path, "is a directory"),
            Ok(false) => fail(ErrorKind::NotFound, path, "no such file"),
            Err(e) => e,
        }
    }

    async fn body(&self, record: &Record) -> Result<Vec<u8>> {
        match &record.body {
            Body::Inline(bytes) => Ok(bytes.0.clone()),
            Body::Chunks { id } => {
                let hash: Sha = record.sha.0.as_slice().try_into().unwrap_or_default();
                blob::get(&self.kv, id, record.len as usize, &hash).await
            }
        }
    }

    async fn drop_body(&self, record: &Record) -> Result<()> {
        match &record.body {
            Body::Inline(_) => Ok(()),
            Body::Chunks { id } => blob::delete(&self.kv, id, record.len as usize).await,
        }
    }

    /// Removes what writes cut off part-way left behind; answers how many pieces. Call it when
    /// nothing else is writing: a write in progress has pieces nothing names yet.
    pub async fn reclaim(&self) -> Result<usize> {
        let mut named = BTreeSet::new();
        for key in all_keys(&self.kv, ENTRIES).await? {
            if key.ends_with('/') {
                continue;
            }
            let record = self
                .kv
                .get(&key)
                .await?
                .and_then(|b| decode::<Record>(&b).ok());
            if let Some(Body::Chunks { id }) = record.map(|r| r.body) {
                named.insert(id);
            }
        }
        let mut removed = 0;
        for key in all_keys(&self.kv, CHUNKS).await? {
            let id = key.rsplit_once('/').map_or(key.as_str(), |(id, _)| id);
            if !named.contains(id) {
                self.kv.delete(&key).await?;
                removed += 1;
            }
        }
        Ok(removed)
    }
}

impl<K: Kv> Backend for KvFs<K> {
    fn resolve(&self, path: &Path) -> Result<PathBuf> {
        let path = sandboxed(path)?;
        if dir_key(&path).len() > MAX_KEY_BYTES {
            return Err(fail(
                ErrorKind::InvalidFilename,
                &path,
                "the path is too long",
            ));
        }
        Ok(path)
    }

    async fn stat(&self, path: &Path) -> Result<Metadata> {
        if let Some(record) = self.record(path).await? {
            return Ok(Metadata::file(record.len));
        }
        if self.is_dir(path).await? {
            return Ok(Metadata::dir());
        }
        Err(fail(ErrorKind::NotFound, path, "no such file or directory"))
    }

    async fn load(&self, path: &Path) -> Result<Vec<u8>> {
        let Some(mut record) = self.record(path).await? else {
            return Err(self.missing(path).await);
        };
        loop {
            let damaged = match self.body(&record).await {
                Err(e) if e.kind() == ErrorKind::InvalidData => e,
                other => return other,
            };
            // Replaced while it was read? Then the newer version is the answer.
            match self.record(path).await? {
                Some(now) if encode(&now) != encode(&record) => record = now,
                Some(_) => return Err(damaged),
                None => return Err(self.missing(path).await),
            }
        }
    }

    async fn store(&self, path: &Path, bytes: &[u8], create: Create) -> Result<()> {
        self.check_parent(path).await?;
        let replaced = self.record(path).await?;
        if self.is_dir(path).await? {
            let kind = match create {
                Create::New => ErrorKind::AlreadyExists,
                Create::OrReplace => ErrorKind::IsADirectory,
            };
            return Err(fail(kind, path, "is a directory"));
        }
        if create == Create::New && replaced.is_some() {
            return Err(fail(ErrorKind::AlreadyExists, path, "exists"));
        }
        let hash = blob::sha(bytes);
        let body = if bytes.len() <= INLINE_BYTES {
            Body::Inline(Bytes(bytes.to_vec()))
        } else {
            let id = chunk_id(path, &hash, replaced.as_ref());
            blob::put(&self.kv, &id, bytes).await?;
            Body::Chunks { id }
        };
        let record = Record {
            len: bytes.len() as u64,
            sha: Bytes(hash.to_vec()),
            body,
        };
        if let Err(refused) = self.kv.set(&file_key(path), encode(&record)).await {
            self.drop_body(&record).await?;
            return Err(refused);
        }
        match replaced {
            Some(old) => self.drop_body(&old).await,
            None => Ok(()),
        }
    }

    async fn make_dir(&self, path: &Path) -> Result<()> {
        if self.is_dir(path).await? || self.record(path).await?.is_some() {
            return Err(fail(ErrorKind::AlreadyExists, path, "exists"));
        }
        self.check_parent(path).await?;
        self.kv.set(&dir_key(path), vec![1]).await
    }

    async fn children(&self, dir: &Path) -> Result<Vec<(OsString, FileType)>> {
        if !self.is_dir(dir).await? {
            return Err(match self.record(dir).await? {
                Some(_) => fail(ErrorKind::NotADirectory, dir, "is a file"),
                None => fail(ErrorKind::NotFound, dir, "no such directory"),
            });
        }
        let prefix = format!("{ENTRIES}{}//", dir.to_str().unwrap_or_default());
        let keys = all_keys(&self.kv, &prefix).await?;
        let child = |key: &String| {
            let name = &key[prefix.len()..];
            match name.strip_suffix('/') {
                Some(name) => (name.into(), FileType::DIR),
                None => (name.into(), FileType::FILE),
            }
        };
        Ok(keys.iter().map(child).collect())
    }

    async fn unlink(&self, path: &Path) -> Result<()> {
        let Some(record) = self.record(path).await? else {
            return Err(self.missing(path).await);
        };
        self.kv.delete(&file_key(path)).await?;
        self.drop_body(&record).await
    }

    async fn unlink_dir(&self, path: &Path) -> Result<()> {
        if is_root(path) {
            return Err(fail(
                ErrorKind::InvalidInput,
                path,
                "the folder itself stays",
            ));
        }
        if !self.children(path).await?.is_empty() {
            return Err(fail(ErrorKind::DirectoryNotEmpty, path, "is not empty"));
        }
        self.kv.delete(&dir_key(path)).await
    }
}
