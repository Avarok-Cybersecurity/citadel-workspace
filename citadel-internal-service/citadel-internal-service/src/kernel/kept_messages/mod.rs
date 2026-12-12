//! The conversations of the device's accounts, as the two agents of one device bring them together
//! (docs/AGENT-HANDOVER.md, "Conversations").
//!
//! Each agent keeps the conversations it had a hand in, and the accounts move without them. While
//! the installed agent was away the in-page agent kept what was said; when it is back and has the
//! accounts, these follow, one conversation at a time: the in-page agent's standby gives its
//! records (give.rs), the installed agent merges them into its own (take.rs), and the page carries
//! the bytes. What was merged is stored and read back before the standby removes anything, and
//! merging it again changes nothing, so a move cut short at any point goes on from there.

pub(crate) mod give;
#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod take;

use citadel_internal_service_types::{KeptMessages, KeptMessagesAnswer, KeptRecord};
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// What the first two records of a conversation are called; after them come its pages, by number.
/// One a conversation does not have is given empty, so that a record's place says which it is.
pub(crate) const METADATA: &str = "metadata";
pub(crate) use crate::kernel::conversations::changes::CHANGES;

/// What `step` came to, as the page is told it.
pub(crate) fn answer(request_id: Uuid, done: Result<KeptMessagesAnswer, String>) -> KeptMessages {
    KeptMessages {
        cid: 0,
        request_id: Some(request_id),
        answer: done.unwrap_or_else(KeptMessagesAnswer::Failed),
    }
}

/// The digest of a conversation's records, each with its name, in order.
#[derive(Default)]
pub(crate) struct RecordsDigest(Sha256);

impl RecordsDigest {
    pub(crate) fn add(&mut self, record: &KeptRecord) {
        for part in [record.name.as_bytes(), &record.value] {
            self.0.update((part.len() as u64).to_le_bytes());
            self.0.update(part);
        }
    }

    pub(crate) fn finish(self) -> Vec<u8> {
        self.0.finalize().to_vec()
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "tests/mod.rs"]
mod tests;
