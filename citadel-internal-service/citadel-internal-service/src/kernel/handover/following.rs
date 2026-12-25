//! What a browser takes of the copy the installed agent lends it. Pure.

use super::books::followed;
use super::manifest::Manifest;
use super::ports::{store_error, Stored};
use super::take_rules::Taking;
use super::Refusal;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey};
use std::collections::BTreeSet;

/// All that is newer, and of the records that are of several accounts, this browser's own for those
/// the copy does not name. Such a record is looked at again when it was taken already: an account
/// shown since is in it only now.
pub(super) fn following(
    manifest: &Manifest,
    incoming: &[AccountRecord],
    stored: &Stored,
    newer: Vec<&AccountRecord>,
) -> Result<Taking, Refusal> {
    let named = incoming.iter().filter_map(|record| match record.key {
        AccountRecordKey::Account { cid } => Some(cid),
        _ => None,
    });
    let named: BTreeSet<u64> = named.collect();
    let mut write: Vec<AccountRecord> = Vec::new();
    for record in newer
        .iter()
        .copied()
        .chain(manifest.taken_already(incoming))
    {
        let bytes = match (record.key, &record.bytes) {
            (AccountRecordKey::PeerPins | AccountRecordKey::DeviceStandings, Some(theirs)) => {
                let own = stored.get(&record.key).map(Vec::as_slice);
                let book = followed(record.key, own, theirs, &named).map_err(store_error)?;
                if own == Some(book.as_slice()) && !newer.contains(&record) {
                    continue;
                }
                Some(book)
            }
            (_, bytes) => bytes.clone(),
        };
        write.push(AccountRecord {
            bytes,
            ..record.clone()
        });
    }
    write.sort_by_key(|record| record.key);
    Ok(Taking {
        write,
        ..Taking::default()
    })
}
