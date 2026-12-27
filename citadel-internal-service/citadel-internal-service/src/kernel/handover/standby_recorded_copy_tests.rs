//! A copy as an agent of version 0.15.39 gives it, recorded with real programs on one computer
//! (tests/fixtures/copies/README.md), taken in by a browser. Every kind of record it holds is
//! accepted, and once is enough.

use super::*;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::collections::BTreeSet;

/// Kinds of record that this recording has none of. That version has no `FileKeys` at all; the
/// others it sends for an account that has them.
const NOT_IN_IT: [&str; 4] = ["FileKeys", "Identity", "KeptSession", "MailboxKey"];

#[derive(serde::Deserialize)]
struct Recorded {
    account: u64,
    records: serde_json::Value,
}

/// The recording, with each record's bytes as base64 rather than a list of numbers.
pub(super) fn recorded() -> (u64, AccountRecords) {
    let text = include_str!("../../../tests/fixtures/copies/from-0.15.39.json");
    let mut copy: Recorded = serde_json::from_str(text).unwrap();
    for record in copy.records["records"].as_array_mut().unwrap() {
        let bytes = STANDARD.decode(record["bytes"].as_str().unwrap()).unwrap();
        record["bytes"] = serde_json::to_value(bytes).unwrap();
    }
    (copy.account, serde_json::from_value(copy.records).unwrap())
}

fn kind(key: &AccountRecordKey) -> String {
    let name = format!("{key:?}");
    name.split([' ', '{']).next().unwrap().to_string()
}

pub(super) async fn follows(browser: &Standby, records: AccountRecords) -> Vec<AccountRecordKey> {
    let request = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records,
        lease: LeaseIntent::FollowLease,
    };
    match browser.answer(request).await {
        Some(InternalServiceResponse::AccountRecordsImported(done)) => done.written,
        other => panic!("the copy was not taken: {other:?}"),
    }
}

#[tokio::test]
async fn a_recorded_copy_is_taken_whole_and_the_same_one_again_changes_nothing() {
    let (account, copy) = recorded();
    let sent: BTreeSet<_> = copy.records.iter().map(|record| record.key).collect();
    let dir = fresh_dir();
    let browser = Standby::open(backend(&dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let first = follows(&browser, copy.clone()).await;
    let again = follows(&browser, copy).await;
    let own = export(&browser).await;
    drop(browser);
    let _ = std::fs::remove_dir_all(&dir);

    let first: BTreeSet<_> = first.into_iter().collect();
    assert_eq!(first, sent);
    assert!(sent.contains(&AccountRecordKey::Account { cid: account }));
    assert_eq!(again, vec![]);
    let held: BTreeSet<_> = own.records.iter().map(|record| record.key).collect();
    assert!(held.contains(&AccountRecordKey::PageValues), "{held:?}");
    let missing: Vec<_> = NOT_IN_IT.iter().map(|kind| kind.to_string()).collect();
    assert!(!sent.iter().any(|key| missing.contains(&kind(key))));
}
