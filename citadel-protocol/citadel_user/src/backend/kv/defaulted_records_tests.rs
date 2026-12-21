//! A field added with a serde default is absent from every store written before it existed. Such
//! a store still loads (the default applies), and from then on it must give its whole-account
//! record too: the handover and the browser's mirror read the account from the store, and refused
//! it while the new field had no record ("record … inner/stolen … is not stored").
//!
//! Control: drop the `fill_absent_leaves` commit in `load_stored` → this test fails with
//! "is not stored".

use super::{slot_paths, KvAccounts, RecordKey};
use crate::backend::std_file_io::StdFileIO;
use crate::serialization::SyncIO;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_io::tokio;
use citadel_kv::Batch;
use std::sync::Arc;

type Account = crate::client_account::ClientNetworkAccount<StackedRatchet, StackedRatchet>;
const FIXTURE: &[u8] = include_bytes!("../../../tests/fixtures/cnac-before-signing-key.bin");

/// Every field of the account added with a serde default after records were first stored.
const DEFAULTED: [&[u8]; 3] = [b"p2p_signing_key", b"devices", b"stolen"];

fn inner(field: &[u8]) -> Vec<u8> {
    RecordKey::account()
        .child(b"inner")
        .child(field)
        .into_bytes()
}

#[tokio::test(flavor = "current_thread")]
async fn a_store_written_before_a_defaulted_field_existed_still_gives_its_record() {
    let dir = std::env::temp_dir().join(format!("kv_defaulted_{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    let home = format!("{}/", dir.display());
    let account = Account::deserialize_from_vector(FIXTURE).expect("the fixture loads");
    let cid = account.get_cid();
    let stem = format!("{home}{cid}");

    // The store as an older agent left it: every record but those of the later fields.
    let before = KvAccounts::new(Arc::new(StdFileIO));
    before.save(&stem, &account).await.unwrap();
    let mut older = Batch::new();
    for field in DEFAULTED {
        let _ = older.delete(inner(field));
    }
    before.write(cid, &stem, None, Some(older)).await.unwrap();
    drop(before);

    // The next start, by an agent that has the fields.
    let after = KvAccounts::new(Arc::new(StdFileIO));
    let mut loaded = after
        .load::<StackedRatchet, StackedRatchet>(&[home.as_str()])
        .await
        .unwrap();
    let reloaded = loaded.remove(&cid).expect("the older store still loads");
    let record = after.stored_bytes(&stem, &reloaded).await;
    let again = after.stored_bytes(&stem, &reloaded).await;
    let slots_kept = slot_paths(&stem)
        .iter()
        .any(|p| std::path::Path::new(p).exists());
    let _ = std::fs::remove_dir_all(&dir);

    assert!(slots_kept, "the store was not kept");
    let record = record.expect("the older store gives its record");
    // Not compared with the account's own bytes: decoding gives a ratchet a fresh nonce base.
    let handed = Account::deserialize_from_vector(&record).expect("the record is an account");
    assert_eq!(handed.get_cid(), cid);
    assert_eq!(
        again.unwrap(),
        record,
        "an unchanged store gives the same record"
    );
}
