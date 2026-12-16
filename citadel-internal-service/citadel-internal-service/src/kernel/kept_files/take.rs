//! The side the files go to: the installed agent stores each as if it had been sent here, reads
//! it back, and records that it has it.

use super::taking::{held_for, received_from, Taking, STORE_QUEUE_GROUPS};
use super::Keep;
use crate::kernel::handover::THIS_AGENT;
use crate::kernel::pulled_reads::{Recorded, MAX_READ_CHUNK_BYTES};
use crate::kernel::received_files::{entry, moved_here, Entry};
use citadel_internal_service_types::{KeptFile, KeptFileName, KeptFileSettled, KeptFileTaken};
use citadel_io::tokio::sync::mpsc::{channel, unbounded_channel};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::Mutex;

/// The file being taken: one at a time, as the page sends them.
pub(crate) type Slot = Mutex<Option<Taking>>;

const OUT_OF_ORDER: &str = "these bytes do not follow the last ones; send the file again";

/// What this agent makes of a file it is offered.
enum Offer {
    Wanted(Want),
    Not(KeptFileTaken),
}

enum Want {
    Received(Box<Entry>, u64),
    Held,
}

impl Keep {
    /// Takes the next bytes of `file`. Those at offset 0 begin it, again if need be, and have its
    /// digest beside them.
    pub(crate) async fn take(
        &self,
        slot: &Slot,
        file: KeptFile,
        offset: u64,
        data: &[u8],
        sha256: Option<&[u8]>,
    ) -> Result<KeptFileTaken, String> {
        let mut slot = slot.lock().await;
        if offset == 0 {
            // One left half way is given up: with its groups gone, the store removes it.
            *slot = None;
            let sha256 = sha256.ok_or("the file came with no digest to check it against")?;
            let want = match self.offered(&file, sha256).await? {
                Offer::Wanted(want) => want,
                Offer::Not(taken) => return Ok(taken),
            };
            *slot = Some(self.begin(&file, sha256, &want).await?);
        }
        let mut taking = slot.take().ok_or(OUT_OF_ORDER)?;
        if taking.file != file || taking.come != offset {
            return Err(OUT_OF_ORDER.into());
        }
        taking.push(data).await?;
        if taking.come < file.size {
            *slot = Some(taking);
            return Ok(KeptFileTaken::More);
        }
        // Asked again at the end: the owner may have stored a newer object here, or the account
        // may have gone, while the bytes came.
        let sha256 = taking.sha256.clone();
        let want = match self.offered(&file, &sha256).await? {
            Offer::Wanted(want) => want,
            Offer::Not(taken) => return Ok(taken),
        };
        let path = taking.finish().await?;
        self.check_and_record(&file, &want, path, sha256).await
    }

    /// What this agent makes of `file`, whose digest is `sha256`.
    async fn offered(&self, file: &KeptFile, sha256: &[u8]) -> Result<Offer, String> {
        match &file.name {
            KeptFileName::Received { cid, entry: key } => {
                let ledger = self.accounts.ledger(*cid);
                let Some(entry) = entry(ledger.as_ref(), key).await? else {
                    return Ok(Offer::Not(KeptFileTaken::Unknown));
                };
                if entry.holder != THIS_AGENT {
                    return Ok(Offer::Wanted(Want::Received(Box::new(entry), *cid)));
                }
                // Recorded already: a move was cut short before the other copy was removed.
                let mine = entry.file.saved.to_string_lossy();
                Ok(Offer::Not(match self.is_here(&mine, sha256).await? {
                    true => copied(sha256),
                    false => KeptFileTaken::Unknown,
                }))
            }
            KeptFileName::Held { owner_cid, path } => {
                let mine = self.store.held_object(*owner_cid, path).await;
                let Some(mine) = mine.map_err(|e| e.into_string())? else {
                    return Ok(Offer::Wanted(Want::Held));
                };
                let at = self.store.held_object_file(*owner_cid, path);
                let at = at.map_err(|e| e.into_string())?;
                if self.is_here(&at, sha256).await? {
                    return Ok(Offer::Not(copied(sha256)));
                }
                // One clock stamped both, so the owner stored the newer one last.
                Ok(match (mine.stored_ms, file.stored_at_ms) {
                    (Some(mine), Some(theirs)) if mine < theirs => Offer::Wanted(Want::Held),
                    (Some(_), Some(_)) => {
                        Offer::Not(KeptFileTaken::Settled(KeptFileSettled::Replaced))
                    }
                    // Nothing says which is newer, so neither goes.
                    _ => Offer::Not(KeptFileTaken::Unknown),
                })
            }
        }
    }

    /// Whether the file at `path` is the one `sha256` is of.
    async fn is_here(&self, path: &str, sha256: &[u8]) -> Result<bool, String> {
        let there = self.store.io.exists(path).await;
        if !there.map_err(|e| e.into_string())? {
            return Ok(false);
        }
        Ok(self.digest_of(path).await? == sha256)
    }

    async fn begin(&self, file: &KeptFile, sha256: &[u8], want: &Want) -> Result<Taking, String> {
        self.files.room_for(file.size).await?;
        let (metadata, group_len) = match want {
            Want::Received(entry, _) => {
                let group_len = MAX_READ_CHUNK_BYTES as usize;
                (received_from(entry.sender, file, group_len)?, group_len)
            }
            Want::Held => held_for(file)?,
        };
        let (groups, coming) = channel(STORE_QUEUE_GROUPS);
        let (at_tx, at) = unbounded_channel();
        let accounts = Arc::clone(&self.accounts);
        let stored = tokio::spawn(async move { accounts.store(coming, &metadata, at_tx).await });
        Ok(Taking {
            file: file.clone(),
            sha256: sha256.to_vec(),
            come: 0,
            group_len,
            group: Vec::new(),
            groups,
            at,
            stored,
        })
    }

    /// Reads the copy at `path` back, and records it if it is the file `sha256` is of.
    async fn check_and_record(
        &self,
        file: &KeptFile,
        want: &Want,
        path: PathBuf,
        sha256: Vec<u8>,
    ) -> Result<KeptFileTaken, String> {
        if !self.is_here(&path.to_string_lossy(), &sha256).await? {
            self.forget(file, &path).await?;
            return Err("the copy read back is not the file that was sent".into());
        }
        let Want::Received(entry, cid) = want else {
            return Ok(copied(&sha256));
        };
        let identity = self.files.identify(&path).await;
        let copy = Recorded {
            identity: identity.ok_or("the copy is gone")?,
            saved: path.clone(),
            transfer: None,
        };
        let ledger = self.accounts.ledger(*cid);
        if moved_here(ledger.as_ref(), THIS_AGENT, entry, copy).await? {
            return Ok(copied(&sha256));
        }
        // The record of it changed meanwhile, so nothing here names the copy.
        self.forget(file, &path).await?;
        Ok(KeptFileTaken::Unknown)
    }

    async fn forget(&self, file: &KeptFile, path: &std::path::Path) -> Result<(), String> {
        match &file.name {
            KeptFileName::Received { .. } => self.files.remove_file(path).await,
            KeptFileName::Held { owner_cid, path } => {
                let removed = self.store.remove_held_object(*owner_cid, path).await;
                removed.map_err(|e| e.into_string())
            }
        }
    }
}

fn copied(sha256: &[u8]) -> KeptFileTaken {
    KeptFileTaken::Settled(KeptFileSettled::Copied {
        sha256: sha256.to_vec(),
    })
}
