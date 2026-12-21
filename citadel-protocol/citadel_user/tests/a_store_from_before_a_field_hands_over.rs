//! An account stored by an agent older than a field added with a serde default (0.15.31 added
//! `stolen`; the signing key and the device roster came the same way) is handed over like any
//! other. The handover's export and every mirror read each account's record from its store; a
//! store without the new field's record was refused ("record … inner/stolen … is not stored"),
//! which failed the whole export, so the browser could neither mirror nor hand the sessions back
//! after an agent restart.
//!
//! Control: drop the `fill_absent_leaves` call in `migrate.rs::load_stored` → this test fails.
#[path = "common/server_accounts.rs"]
mod server_accounts;

use citadel_io::tokio;
use citadel_kv::{Batch, CompactionPolicy, FileSlot, Purge, Store};
use server_accounts::{cheap_argon, file_backend, fresh_dir, manager, register_own};
use std::path::Path;

/// The fields added with a serde default after accounts were first stored as records.
const LATER_FIELDS: [&[u8]; 3] = [b"p2p_signing_key", b"devices", b"stolen"];

/// The record key of the account's `inner.<field>`: namespace 1, each segment closed by 0, 1.
fn inner_field(field: &[u8]) -> Vec<u8> {
    let mut key = vec![1];
    for segment in [b"inner".as_slice(), field] {
        key.extend_from_slice(segment);
        key.extend_from_slice(&[0, 1]);
    }
    key
}

/// Takes the later fields' records out of the store at `stem`, as an older agent left it.
fn as_an_older_agent_stored_it(stem: &Path) {
    let slots = ["ckv0", "ckv1"].map(|ext| FileSlot::open(stem.with_extension(ext)).unwrap());
    let policy = CompactionPolicy {
        min_bytes: 1 << 20,
        waste_num: 1,
        waste_den: 2,
        snapshot_frame_bytes: 256 << 10,
        purge: Purge::Nothing,
    };
    let (mut store, _) = Store::open(slots, policy).unwrap();
    for field in LATER_FIELDS {
        assert!(
            store.get(&inner_field(field)).unwrap().is_some(),
            "no record {field:?} to take out"
        );
    }
    let mut batch = Batch::new();
    for field in LATER_FIELDS {
        let _ = batch.delete(inner_field(field));
    }
    store.commit(&batch).unwrap();
}

#[tokio::test]
async fn an_account_stored_before_a_later_field_is_handed_over_and_adopted() {
    let (from_dir, to_dir) = (fresh_dir("older_store_from"), fresh_dir("older_store_to"));
    let first = manager(file_backend(&from_dir), cheap_argon()).await;
    let cid = register_own(&first, "older_store_alice").await;
    drop(first);
    as_an_older_agent_stored_it(
        &from_dir
            .join("accounts")
            .join("personal")
            .join(cid.to_string()),
    );

    let restarted = manager(file_backend(&from_dir), cheap_argon()).await;
    let record = restarted
        .get_persistence_handler()
        .stored_account_record(cid)
        .await;
    let again = restarted
        .get_persistence_handler()
        .stored_account_record(cid)
        .await;
    let to = manager(file_backend(&to_dir), cheap_argon()).await;
    let adopted = match &record {
        Ok(Some(bytes)) => Some(
            to.get_persistence_handler()
                .adopt_account_record(bytes.clone())
                .await,
        ),
        _ => None,
    };
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );

    let record = record
        .expect("the older store gives its record")
        .expect("the account is held");
    assert_eq!(
        again.unwrap().as_deref(),
        Some(record.as_slice()),
        "an unchanged store gives the same record"
    );
    assert_eq!(adopted.unwrap().unwrap(), cid, "the other store adopts it");
}
