//! A browser's store as an agent of version 0.15.39 leaves it, every record stamped by that
//! version's rule: the bytes stored, page values with the delivery notes among them, and no file
//! keys. The installed agent holds the lease, and the browser gives back what it has.

use super::super::super::manifest::digest;
use super::recorded_copy::{follows, recorded};
use super::*;
use citadel_internal_service_types::AccountRecord;
use citadel_sdk::backend_kv_store::DATA_MAP_KEY;
use std::collections::BTreeMap;

type Values = BTreeMap<String, Vec<u8>>;

const NOTE: &str = "ilm_requeue_done_";

async fn keep(browser: &Standby, key: &str, value: &[u8]) {
    let store = &browser.signers;
    store
        .store_byte_map_value(0, 0, DATA_MAP_KEY, key, value.to_vec())
        .await
        .unwrap();
}

/// The recorded copy's records in a browser's store, and the copy.
async fn left_by_0_15_39() -> (Standby, AccountRecords) {
    let (_, copy) = recorded();
    let browser = Standby::open(backend(&fresh_dir()), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    follows(&browser, copy.clone()).await;
    let side = browser.side();
    let mut manifest = side.manifest().await.unwrap();
    manifest.forget(AccountRecordKey::FileKeys);
    for record in &copy.records {
        if record.key == AccountRecordKey::PageValues {
            let bytes = record.bytes.as_deref();
            let values: Values = bincode2::deserialize(bytes.unwrap()).unwrap();
            assert!(values.keys().any(|key| key.starts_with(NOTE)));
            for (key, value) in &values {
                keep(&browser, key, value).await;
            }
            manifest.written(record.key, record.generation, digest(bytes));
        }
    }
    side.save(&manifest).await.unwrap();
    (browser, copy)
}

/// The value `key` as the browser's store holds it.
async fn held(browser: &Standby, key: &str) -> Option<Vec<u8>> {
    let store = &browser.signers;
    let all = store.get_byte_map_values_by_key(0, 0, DATA_MAP_KEY).await;
    all.unwrap().remove(key)
}

/// Every record but the page values goes back, at the generation it had.
async fn gives_the_rest(browser: &Standby, copy: &AccountRecords) {
    let given = export(browser).await;
    assert!(given.lease.unwrap().holder == LeaseHolder::InstalledAgent);
    let of = |key| given.records.iter().find(|one| one.key == key);
    for record in &copy.records {
        let there = of(record.key).map(|one| one.generation);
        let expected = (record.key != AccountRecordKey::PageValues).then_some(record.generation);
        assert_eq!(there, expected, "{:?}", record.key);
    }
}

#[tokio::test]
async fn every_record_but_the_page_values_goes_back_before_a_copy_and_after_one() {
    let (browser, copy) = left_by_0_15_39().await;
    gives_the_rest(&browser, &copy).await;
    follows(&browser, copy.clone()).await;
    gives_the_rest(&browser, &copy).await;
}

#[tokio::test]
async fn a_page_value_or_a_note_changed_without_the_lease_stays_in_the_browser() {
    for key in ["citadel_sessions", NOTE] {
        let (browser, copy) = left_by_0_15_39().await;
        keep(&browser, key, b"changed").await;
        gives_the_rest(&browser, &copy).await;
        assert_eq!(held(&browser, key).await.unwrap(), b"changed");
    }
}

#[tokio::test]
async fn the_writers_next_page_values_are_taken_and_go_back_from_then_on() {
    let (browser, mut copy) = left_by_0_15_39().await;
    for record in &mut copy.records {
        if record.key == AccountRecordKey::PageValues {
            record.generation.lease = copy.lease.unwrap().generation;
        }
    }
    let taken = follows(&browser, copy).await;
    assert!(taken.contains(&AccountRecordKey::PageValues));
    let given = export(&browser).await;
    let of = |one: &&AccountRecord| one.key == AccountRecordKey::PageValues;
    let bytes = given.records.iter().find(of).unwrap().bytes.clone();
    let values: Values = bincode2::deserialize(&bytes.unwrap()).unwrap();
    assert!(
        !values.keys().any(|key| key.starts_with("ilm_")),
        "{values:?}"
    );
}
