//! The files of the device's accounts, as the two agents of one device move and remove them
//! (docs/AGENT-HANDOVER.md, "Files").
//!
//! While the installed agent is away the in-page agent receives files and holds objects for
//! peers, in the browser's storage. When the installed agent is back the accounts move to it
//! (kernel/handover), and then these files, one at a time: the in-page agent's standby gives
//! (give.rs), the installed agent takes (take.rs), and the page carries the bytes. The order is
//! copy, read back and compare, record, and only then remove, so a move cut short at any point
//! leaves at least one good copy, and the next one goes on from there.

pub(crate) mod accounts;
pub(crate) mod give;
pub(crate) mod removal;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod take;
#[cfg(not(target_arch = "wasm32"))]
mod taking;

use crate::kernel::files::AgentFiles;
use crate::kernel::pulled_reads::MAX_READ_CHUNK_BYTES;
use accounts::Accounts;
use citadel_internal_service_types::{KeptFiles, KeptFilesAnswer};
use citadel_user::backend::file_store::FileStore;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use uuid::Uuid;

/// One agent's accounts and their files.
pub(crate) struct Keep {
    pub accounts: Arc<dyn Accounts>,
    pub files: Arc<dyn AgentFiles>,
    pub store: FileStore,
}

impl Keep {
    /// The digest of the file at `path`, as it reads now.
    async fn digest_of(&self, path: &str) -> Result<Vec<u8>, String> {
        let mut digest = Sha256::new();
        let mut offset = 0;
        loop {
            let chunk = self
                .store
                .io
                .read_range(path, offset, MAX_READ_CHUNK_BYTES as usize)
                .await
                .map_err(|e| e.into_string())?;
            if chunk.is_empty() {
                return Ok(digest.finalize().to_vec());
            }
            offset += chunk.len() as u64;
            digest.update(&chunk);
        }
    }
}

pub(crate) fn answer(request_id: Uuid, done: Result<KeptFilesAnswer, String>) -> KeptFiles {
    KeptFiles {
        cid: 0,
        request_id: Some(request_id),
        answer: done.unwrap_or_else(KeptFilesAnswer::Failed),
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests;
