//! Fields added with a serde default after an account's store was written: the store has no
//! record for them, the account still decodes (the default applies), and the whole-account record
//! made from the store (`assemble`) would refuse it for the missing leaf. At load, the leaves the
//! store lacks are written with the values the defaults gave, so every field added later is
//! covered without a list of them. Only absent keys are put: a stored value is never rewritten
//! (a decoded ratchet does not re-encode to the bytes stored).

use super::account_store::AccountStore;
use super::records_de::RecordSet;
use super::records_ser::{to_records, Part, Records};
use crate::client_account::ClientNetworkAccount;
use crate::misc::AccountError;
use citadel_crypt::ratchets::Ratchet;
use citadel_kv::Batch;

/// The puts of every leaf in `expected`'s layout that `stored` lacks.
pub(crate) fn absent_leaves(expected: &Records, stored: &RecordSet) -> Batch {
    let maps: Vec<&[u8]> = expected
        .layout
        .iter()
        .filter_map(|part| match part {
            Part::Map(path) => Some(path.as_bytes()),
            Part::Leaf(_) => None,
        })
        .collect();
    let mut batch = Batch::new();
    for part in &expected.layout {
        let Part::Leaf(path) = part else { continue };
        let in_a_map = maps.iter().any(|map| path.as_bytes().starts_with(map));
        if in_a_map || stored.get(path).is_some() {
            continue;
        }
        if let Some((_, value)) = expected.entries.iter().find(|(key, _)| key == path) {
            let _ = batch.put(path.as_bytes().to_vec(), value.clone());
        }
    }
    batch
}

/// Writes into `store` the leaves of `account` that `stored` (what `store` holds) lacks.
pub(crate) async fn fill_absent_leaves<R: Ratchet, Fcm: Ratchet>(
    cid: u64,
    store: &mut AccountStore,
    account: &ClientNetworkAccount<R, Fcm>,
    stored: &RecordSet,
) -> Result<(), AccountError> {
    let expected = to_records(account).map_err(AccountError::msg)?;
    let batch = absent_leaves(&expected, stored);
    if batch.is_empty() {
        return Ok(());
    }
    log::info!(target: "citadel", "Account {cid}'s store lacked {} record(s) of fields added since it was written; their defaults are stored", batch.ops().len());
    store.commit(&batch).await
}
