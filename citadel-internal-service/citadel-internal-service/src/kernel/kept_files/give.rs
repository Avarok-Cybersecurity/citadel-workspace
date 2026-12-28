//! The side the files leave: the in-page agent's standby lists, reads and removes them.

use super::Keep;
use crate::kernel::pulled_reads::plan_chunk;
use crate::kernel::received_files::{entries, entry, Entry};
use crate::kernel::requests::file::read_pulled::SDK_FILE_TRANSFER_SUBDIR;
use citadel_internal_service_types::{
    KeptFile, KeptFileName, KeptFileSettled, KeptFilesAnswer, KeptFilesStep, LeaseHolder,
};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// The side that gives is always the page's own agent.
const ME: LeaseHolder = LeaseHolder::InPageAgent;

impl Keep {
    /// Does `step`, one of those the files' present holder answers. `one_apart`: this browser has
    /// an account that the installed agent has another of (kernel/handover/other_accounts.rs).
    pub(crate) async fn give(
        &self,
        step: KeptFilesStep,
        one_apart: bool,
    ) -> Result<KeptFilesAnswer, String> {
        match step {
            KeptFilesStep::List => self.kept(one_apart).await.map(KeptFilesAnswer::Files),
            KeptFilesStep::Read {
                name,
                offset,
                max_len,
            } => self.read(&name, offset, max_len).await,
            KeptFilesStep::Remove { name, because } => {
                self.settle(&name, because).await?;
                Ok(KeptFilesAnswer::Removed)
            }
            KeptFilesStep::Take { .. } => {
                Err("files are moved to the installed agent, not to this one".into())
            }
        }
    }

    async fn kept(&self, one_apart: bool) -> Result<Vec<KeptFile>, String> {
        let mut kept = Vec::new();
        for cid in self.accounts.own().await? {
            kept.extend(self.received_files_of(cid).await?);
        }
        // An object names the peer that stored it, not the account it is held in: it may be the one
        // that stays here.
        if one_apart {
            return Ok(kept);
        }
        let held = self.store.held_objects().await;
        for object in held.map_err(|e| e.into_string())? {
            // With no record of how its owner cut it, it could not be given back by either agent.
            let Some(record) = object.record().map_err(|e| e.into_string())? else {
                continue;
            };
            kept.push(KeptFile {
                file_name: object.metadata.name.clone(),
                size: object.len,
                stored_at_ms: object.stored_ms,
                record: Some(record),
                name: KeptFileName::Held {
                    owner_cid: object.owner,
                    path: object.path,
                },
            });
        }
        Ok(kept)
    }

    async fn received_files_of(&self, cid: u64) -> Result<Vec<KeptFile>, String> {
        let ledger = self.accounts.ledger(cid);
        let entries = entries(ledger.as_ref()).await?;
        let mut kept = Vec::new();
        for entry in &entries {
            let Some(path) = self.place_of(entry, &entries).await else {
                continue;
            };
            let stat = self.store.io.stat(&path.to_string_lossy()).await;
            let stat = stat.map_err(|e| e.into_string())?;
            kept.push(KeptFile {
                name: KeptFileName::Received {
                    cid,
                    entry: entry.key.clone(),
                },
                file_name: last_part(&path),
                size: stat.len,
                stored_at_ms: stat.modified_ms,
                record: None,
            });
        }
        Ok(kept)
    }

    /// Where the file of `entry` is here, if it is. A move that was cut short after the file was
    /// recorded at the other agent left it here, at the path it was received at, unless a later
    /// one of `entries` has that path by now.
    async fn place_of(&self, entry: &Entry, entries: &[Entry]) -> Option<PathBuf> {
        if entry.holder == ME {
            let now = self.files.identify(&entry.file.saved).await;
            return (now.as_ref() == Some(&entry.file.identity)).then(|| entry.file.saved.clone());
        }
        let received = Path::new(&self.store.home).join(SDK_FILE_TRANSFER_SUBDIR);
        let mine = entries.iter().filter(|entry| entry.holder == ME);
        let taken: HashSet<&PathBuf> = mine.map(|entry| &entry.file.saved).collect();
        let left = entry.at.starts_with(received)
            && !taken.contains(&entry.at)
            && self.files.holds(&entry.at).await;
        left.then(|| entry.at.clone())
    }

    /// The file `name` names, in the store.
    async fn find(&self, name: &KeptFileName) -> Result<String, String> {
        match name {
            KeptFileName::Received { cid, entry: key } => {
                let ledger = self.accounts.ledger(*cid);
                let entries = entries(ledger.as_ref()).await?;
                let path = match entry(ledger.as_ref(), key).await? {
                    Some(entry) => self.place_of(&entry, &entries).await,
                    None => None,
                };
                let path = path.ok_or("this browser no longer has the file")?;
                Ok(path.to_string_lossy().into_owned())
            }
            KeptFileName::Held { owner_cid, path } => {
                let file = self.store.held_object_file(*owner_cid, path);
                file.map_err(|e| e.into_string())
            }
        }
    }

    async fn read(
        &self,
        name: &KeptFileName,
        offset: u64,
        max_len: u32,
    ) -> Result<KeptFilesAnswer, String> {
        let path = self.find(name).await?;
        let stat = self.store.io.stat(&path).await;
        let total_size = stat.map_err(|e| e.into_string())?.len;
        let len = plan_chunk(total_size, offset, max_len)?;
        let data = self.store.io.read_range(&path, offset, len).await;
        let data = data.map_err(|e| e.into_string())?;
        let sha256 = match offset == 0 {
            true => Some(self.digest_of(&path).await?),
            false => None,
        };
        Ok(KeptFilesAnswer::Chunk {
            total_size,
            data,
            sha256,
        })
    }

    /// Removes the file `name` names, if `because` shows that it is not the only good copy.
    async fn settle(&self, name: &KeptFileName, because: KeptFileSettled) -> Result<(), String> {
        let path = self.find(name).await?;
        if let KeptFileSettled::Copied { sha256 } = &because {
            if self.digest_of(&path).await? != *sha256 {
                return Err("the other agent's copy is not this file, so this one stays".into());
            }
        }
        match (name, because) {
            (KeptFileName::Held { owner_cid, path }, _) => {
                let removed = self.store.remove_held_object(*owner_cid, path).await;
                removed.map_err(|e| e.into_string())
            }
            (KeptFileName::Received { .. }, KeptFileSettled::Copied { .. }) => {
                self.files.remove_file(Path::new(&path)).await
            }
            (KeptFileName::Received { .. }, KeptFileSettled::Replaced) => {
                Err("a received file is replaced by no other, so it stays".into())
            }
        }
    }
}

fn last_part(path: &Path) -> String {
    let path = path.to_string_lossy();
    path.rsplit(['/', '\\']).next().unwrap_or(&path).to_string()
}
