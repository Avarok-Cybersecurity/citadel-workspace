//! A browser's store as an agent of version 0.15.39 leaves it, every record stamped by that
//! version's rule: the bytes stored, page values with the delivery notes among them, and no file
//! keys. The installed agent holds the lease, and the browser gives back what it has.

use super::super::super::manifest::{digest, Manifest};
use super::recorded_copy::{follows, recorded};
use super::*;
use citadel_internal_service_types::{AccountRecord, RecordGeneration};
use citadel_sdk::backend_kv_store::DATA_MAP_KEY;
use std::collections::BTreeMap;

type Values = BTreeMap<String, Vec<u8>>;

const NOTE: &str = "ilm_requeue_done_";
const ACCOUNTS: &str = "citadel_sessions";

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

/// What goes back of `copy`, each record at the generation it had: all, or all but the page values.
async fn gives(browser: &Standby, copy: &AccountRecords, page_values: bool) {
    let given = export(browser).await;
    assert!(given.lease.unwrap().holder == LeaseHolder::InstalledAgent);
    let of = |key| given.records.iter().find(|one| one.key == key);
    for record in &copy.records {
        let there = of(record.key).map(|one| one.generation);
        let expected = (page_values || record.key != AccountRecordKey::PageValues)
            .then_some(record.generation);
        assert_eq!(there, expected, "{:?}", record.key);
    }
}

#[tokio::test]
async fn every_record_goes_back_before_a_copy_and_after_one() {
    let (browser, copy) = left_by_0_15_39().await;
    gives(&browser, &copy, true).await;
    follows(&browser, copy.clone()).await;
    gives(&browser, &copy, true).await;
}

/// The page values that version reads in the browser's store: the delivery notes among them.
async fn read_there(browser: &Standby) -> Option<Vec<u8>> {
    let store = &browser.signers;
    let all = store.get_byte_map_values_by_key(0, 0, DATA_MAP_KEY).await;
    let read: Values = all.unwrap().into_iter().collect();
    assert!(read.keys().any(|key| key.starts_with(NOTE)));
    assert!(read.contains_key(ACCOUNTS));
    Some(bincode2::serialize(&read).unwrap())
}

/// That version gives nothing while the stored stamp is not of what it reads.
async fn that_version_gives(browser: &Standby) {
    let list = browser.side().manifest.load().await.unwrap().unwrap();
    let list: Manifest = serde_json::from_slice(&list).unwrap();
    let stamped = list.stamps()[&AccountRecordKey::PageValues].digest;
    assert_eq!(stamped, digest(read_there(browser).await.as_deref()));
}

/// The writer's next copy, with the person's saved accounts as `accounts`.
fn next(copy: &mut AccountRecords, accounts: &[u8]) {
    let lease = copy.lease.unwrap().generation;
    for record in &mut copy.records {
        if record.key == AccountRecordKey::PageValues {
            let bytes = record.bytes.as_deref().unwrap();
            let mut values: Values = bincode2::deserialize(bytes).unwrap();
            let _before = values.insert(ACCOUNTS.to_string(), accounts.to_vec());
            values.retain(|key, _| !key.starts_with("ilm_"));
            record.bytes = Some(bincode2::serialize(&values).unwrap());
            let seq = record.generation.seq + 1;
            record.generation = RecordGeneration { lease, seq };
        }
    }
}

#[tokio::test]
async fn page_values_are_stamped_in_the_store_as_that_version_reads_them() {
    let (_, copy) = recorded();
    let browser = Standby::open(backend(&fresh_dir()), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    keep(&browser, NOTE, b"[1,2]").await;
    follows(&browser, copy).await;
    export(&browser).await;
    that_version_gives(&browser).await;
}

/// This version, that one and this one again over one store, a page value changed on each side.
#[tokio::test]
async fn a_change_made_under_either_version_goes_back_under_the_other() {
    let (browser, mut copy) = left_by_0_15_39().await;
    next(&mut copy, b"[1]");
    follows(&browser, copy.clone()).await;
    that_version_gives(&browser).await;

    next(&mut copy, b"[2]");
    keep(&browser, ACCOUNTS, b"[2]").await;
    let of = |one: &&AccountRecord| one.key == AccountRecordKey::PageValues;
    let generation = copy.records.iter().find(of).unwrap().generation;
    let bytes = read_there(&browser).await;
    let list = &browser.side().manifest;
    let mut manifest: Manifest =
        serde_json::from_slice(&list.load().await.unwrap().unwrap()).unwrap();
    manifest.written(
        AccountRecordKey::PageValues,
        generation,
        digest(bytes.as_deref()),
    );
    let stored = serde_json::to_vec(&manifest).unwrap();
    list.save(stored).await.unwrap();
    gives(&browser, &copy, true).await;
    assert_eq!(held(&browser, ACCOUNTS).await.unwrap(), b"[2]");

    next(&mut copy, b"[3]");
    follows(&browser, copy.clone()).await;
    gives(&browser, &copy, true).await;
    that_version_gives(&browser).await;
    assert_eq!(held(&browser, ACCOUNTS).await.unwrap(), b"[3]");
}

#[tokio::test]
async fn a_page_value_or_a_note_changed_without_the_lease_stays_in_the_browser() {
    for key in [ACCOUNTS, NOTE] {
        let (browser, copy) = left_by_0_15_39().await;
        keep(&browser, key, b"changed").await;
        gives(&browser, &copy, false).await;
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
