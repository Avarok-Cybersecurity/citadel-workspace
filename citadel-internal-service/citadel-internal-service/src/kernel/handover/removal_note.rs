//! What says that an account was deleted while the installed agent was away: signed with the
//! account's own signing key, under a label used for nothing else. Pure.

use super::known_accounts::key_digest;
use citadel_internal_service_types::{RemovalAct, RemovalNote};
use citadel_sdk::prelude::AccountSigningKey;

const LABEL: &[u8] = b"citadel-agent-account-removed-v1";
const DAY_MS: u64 = 24 * 60 * 60 * 1000;
/// How long a note says anything.
pub(crate) const LASTS_MS: u64 = 90 * DAY_MS;
/// Both agents read one computer's clock, which may have been set back since.
const AHEAD_MS: u64 = 5 * 60 * 1000;

/// Every field has one length, so no two statements read the same.
fn statement(act: RemovalAct, cid: u64, public_key: &[u8], made_at_ms: u64) -> Vec<u8> {
    let act = match act {
        RemovalAct::Deleted => 1,
        RemovalAct::Removed => 2,
    };
    [
        LABEL,
        &[0, act],
        &cid.to_be_bytes(),
        &key_digest(public_key),
        &made_at_ms.to_be_bytes(),
    ]
    .concat()
}

pub(crate) fn deleted(key: &AccountSigningKey, cid: u64, made_at_ms: u64) -> RemovalNote {
    let (act, public_key) = (RemovalAct::Deleted, key.public_key());
    let signature = key.sign(&statement(act, cid, &public_key, made_at_ms));
    RemovalNote {
        cid,
        act,
        public_key,
        made_at_ms,
        signature,
    }
}

pub(crate) fn lasts(note: &RemovalNote, now_ms: u64) -> bool {
    let from = note.made_at_ms.saturating_sub(AHEAD_MS);
    (from..=note.made_at_ms.saturating_add(LASTS_MS)).contains(&now_ms)
}

/// Whether the key in the note signed it, for a deletion, at a time that still counts.
pub(crate) fn holds(note: &RemovalNote, now_ms: u64) -> bool {
    let said = || statement(note.act, note.cid, &note.public_key, note.made_at_ms);
    note.act == RemovalAct::Deleted
        && lasts(note, now_ms)
        && AccountSigningKey::verifies(&note.public_key, &said(), &note.signature)
}

#[cfg(test)]
#[path = "removal_note_tests.rs"]
mod tests;
