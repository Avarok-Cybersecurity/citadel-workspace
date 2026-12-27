//! What a window keeps beside the accounts, in the agent's own record (CID 0), over real stores:
//! the saved-account list the first screen reads, the contact requests in flight, the passkey
//! records the sign-in form looks up before anyone is signed in. The SDK lists no CID 0 account,
//! so an export that walks the accounts never sees them.

use super::*;
use citadel_sdk::backend_kv_store::DATA_MAP_KEY;
use citadel_sdk::prelude::StackedRatchet;

/// The agent's own record: no session, no peer.
const AGENT: u64 = 0;
const NO_PEER: u64 = 0;
/// What the first screen lists as "Welcome back" (citadel-workspaces lib/connection).
const SAVED_ACCOUNTS: &str = "citadel_sessions";

async fn accounts(dir: &std::path::Path) -> AccountManager<StackedRatchet, StackedRatchet> {
    AccountManager::new(backend(dir), None, None, None)
        .await
        .unwrap()
}

async fn window_value(dir: &std::path::Path, key: &str) -> Option<Vec<u8>> {
    accounts(dir)
        .await
        .get_persistence_handler()
        .get_byte_map_value(AGENT, NO_PEER, DATA_MAP_KEY, key)
        .await
        .unwrap()
}

// Control: write the value into `to_dir` as well before the import → the assertion passes,
// so it reads the store the import wrote and not a constant.
#[tokio::test]
async fn what_a_window_saved_beside_the_accounts_moves_with_them() {
    let (from_dir, to_dir) = (fresh_dir(), fresh_dir());
    let _old = accounts(&from_dir)
        .await
        .get_persistence_handler()
        .store_byte_map_value(
            AGENT,
            NO_PEER,
            DATA_MAP_KEY,
            SAVED_ACCOUNTS,
            b"alice".to_vec(),
        )
        .await
        .unwrap();
    assert_eq!(
        window_value(&from_dir, SAVED_ACCOUNTS).await.as_deref(),
        Some(&b"alice"[..]),
        "the value is on the giving side's disk"
    );
    let from = Standby::open(backend(&from_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let to = Standby::open(backend(&to_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let request = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records: export(&from).await,
        lease: LeaseIntent::TakeLease { ttl_ms: 1_000 },
    };
    let answer = to.answer(request).await;
    drop((from, to));
    let taken = window_value(&to_dir, SAVED_ACCOUNTS).await;
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    assert!(
        matches!(
            answer,
            Some(InternalServiceResponse::AccountRecordsImported(_))
        ),
        "{answer:?}"
    );
    assert_eq!(
        taken.as_deref(),
        Some(&b"alice"[..]),
        "the other agent lists the accounts this one saved"
    );
}

async fn put(dir: &std::path::Path, entries: &[(&str, &[u8])]) {
    let accounts = accounts(dir).await;
    for (key, value) in entries {
        let _old = accounts
            .get_persistence_handler()
            .store_byte_map_value(AGENT, NO_PEER, DATA_MAP_KEY, key, value.to_vec())
            .await
            .unwrap();
    }
}

async fn exported(standby: &Standby, with_page_values: bool) -> AccountRecords {
    let request = InternalServiceRequest::ExportAccountRecords {
        request_id: Uuid::new_v4(),
        renew_lease_for_ms: None,
        with_page_values,
        with_file_keys: true,
        only_kept_sessions: false,
    };
    match standby.answer(request).await {
        Some(InternalServiceResponse::AccountRecordsExported(done)) => done.records,
        other => panic!("not an export: {other:?}"),
    }
}

const CONVERSATION: &str = "msgs_with_peer_7_with_8_metadata";
const AGENT_SETTING: &str = "agent:conversations_held";

// Control: make `carried` return true for every key → the conversation record and the agent's
// setting arrive on the other side, and this fails.
#[tokio::test]
async fn the_agents_own_values_and_conversations_stay_and_a_value_removed_is_removed() {
    let (from_dir, to_dir) = (fresh_dir(), fresh_dir());
    put(
        &from_dir,
        &[
            (SAVED_ACCOUNTS, b"alice"),
            (CONVERSATION, b"c"),
            (AGENT_SETTING, b"a"),
        ],
    )
    .await;
    put(&to_dir, &[("pending_peer_requests", b"stale")]).await;
    let from = Standby::open(backend(&from_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let to = Standby::open(backend(&to_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let request = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records: exported(&from, true).await,
        lease: LeaseIntent::TakeLease { ttl_ms: 1_000 },
    };
    let answer = to.answer(request).await;
    drop((from, to));
    let got = (
        window_value(&to_dir, SAVED_ACCOUNTS).await,
        window_value(&to_dir, CONVERSATION).await,
        window_value(&to_dir, AGENT_SETTING).await,
        window_value(&to_dir, "pending_peer_requests").await,
    );
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    assert!(
        matches!(answer, Some(InternalServiceResponse::AccountRecordsImported(ref done)) if done.written == vec![AccountRecordKey::PageValues]),
        "{answer:?}"
    );
    assert_eq!(got, (Some(b"alice".to_vec()), None, None, None));
}

#[tokio::test]
async fn an_asker_from_before_page_values_never_receives_them() {
    let dir = fresh_dir();
    put(&dir, &[(SAVED_ACCOUNTS, b"alice")]).await;
    let standby = Standby::open(backend(&dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let older = exported(&standby, false).await;
    let newer = exported(&standby, true).await;
    let _ = std::fs::remove_dir_all(&dir);
    let has = |records: &AccountRecords| {
        records
            .records
            .iter()
            .any(|r| r.key == AccountRecordKey::PageValues)
    };
    assert!(!has(&older), "{older:?}");
    assert!(has(&newer), "{newer:?}");
}

/// A made-up list with two fields more, and the same list as it is kept.
const STORED: &str = r#"{"sessions":[{"username":"ada","cid":{"__bigint__":"7"},"password":"made-up-one","serverPassword":"made-up-two"},{"username":"bo"}],"activeSessionIndex":1}"#;
const KEPT: &str = r#"{"sessions":[{"username":"ada","cid":{"__bigint__":"7"}},{"username":"bo"}],"activeSessionIndex":1}"#;

#[tokio::test]
async fn a_saved_account_list_moves_without_the_fields_the_agent_does_not_keep() {
    let (from_dir, to_dir) = (fresh_dir(), fresh_dir());
    let _old = accounts(&from_dir)
        .await
        .get_persistence_handler()
        .store_byte_map_value(
            AGENT,
            NO_PEER,
            DATA_MAP_KEY,
            SAVED_ACCOUNTS,
            STORED.as_bytes().to_vec(),
        )
        .await
        .unwrap();
    let from = Standby::open(backend(&from_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let to = Standby::open(backend(&to_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    // Given twice: the giving side's record keeps its generation, so the second is the same
    // write to the taking side, and neither is refused.
    let (first, second) = (export(&from).await, export(&from).await);
    let generations = |records: &AccountRecords| -> Vec<_> {
        let records = records.records.iter();
        records
            .map(|record| (record.key, record.generation))
            .collect()
    };
    assert_eq!(generations(&first), generations(&second));
    let mut answers = Vec::new();
    for records in [first, second] {
        let request = InternalServiceRequest::ImportAccountRecords {
            request_id: Uuid::new_v4(),
            records,
            lease: LeaseIntent::TakeLease { ttl_ms: 1_000 },
        };
        answers.push(to.answer(request).await);
    }
    drop((from, to));
    let (given, taken) = (
        window_value(&from_dir, SAVED_ACCOUNTS).await,
        window_value(&to_dir, SAVED_ACCOUNTS).await,
    );
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    for answer in answers {
        assert!(
            matches!(
                answer,
                Some(InternalServiceResponse::AccountRecordsImported(_))
            ),
            "{answer:?}"
        );
    }
    let taken: serde_json::Value = serde_json::from_slice(&taken.expect("the list moved")).unwrap();
    assert_eq!(
        taken,
        serde_json::from_str::<serde_json::Value>(KEPT).unwrap()
    );
    // The giving side's stored list is as it was: giving it wrote nothing.
    assert_eq!(given.as_deref(), Some(STORED.as_bytes()));
}
