//! The device standings over real stores: the book moves with the other records, a standby
//! refuses one it could not load, and the live agent exports and adopts its own.

use super::*;

/// alice's standing on this device, certified, in `dir`'s book.
async fn certified_in(
    dir: &std::path::Path,
) -> Arc<crate::kernel::p2p_kex::standings::DeviceStandings> {
    use crate::kernel::p2p_kex::standing::{IdentityStanding, Standing};
    let standings = crate::kernel::p2p_kex::standings::DeviceStandings::load(
        crate::kernel::p2p_kex::device_standing_store_for(&backend(dir)).unwrap(),
    )
    .await
    .unwrap();
    standings
        .change(7, |_| -> Result<_, String> {
            Ok((
                Standing::Identity(IdentityStanding::first_device([0xAB; 16])),
                (),
            ))
        })
        .await
        .unwrap();
    standings
}

// Control: drop the DeviceStandings port from `Standby::open` → the book is not exported, and
// the receiving agent reads no standing for alice.
#[tokio::test]
async fn the_device_standings_move_to_the_other_agent_before_its_sessions() {
    let (from_dir, to_dir) = (fresh_dir(), fresh_dir());
    let made = certified_in(&from_dir).await.get(7);
    let from = Standby::open(backend(&from_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let to = Standby::open(backend(&to_dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let records = export(&from).await;
    let request = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records,
        lease: LeaseIntent::TakeLease { ttl_ms: 1_000 },
    };
    let answer = to.answer(request).await;
    let adopted = crate::kernel::p2p_kex::standings::DeviceStandings::load(
        crate::kernel::p2p_kex::device_standing_store_for(&backend(&to_dir)).unwrap(),
    )
    .await
    .unwrap()
    .get(7);
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    assert!(
        matches!(answer, Some(InternalServiceResponse::AccountRecordsImported(ref done)) if done.written == vec![AccountRecordKey::DeviceStandings]),
        "{answer:?}"
    );
    assert!(made.is_some());
    assert_eq!(adopted, made);
    assert!(
        AccountRecordKey::DeviceStandings < AccountRecordKey::Account { cid: 0 }
            && AccountRecordKey::DeviceStandings < AccountRecordKey::KeptSession { cid: 0 },
        "the standing is in place before any account or session is imported"
    );
}

// Control: make the standby's `reads` accept anything → the unreadable book is written, and the
// active agent would refuse to start over it.
#[tokio::test]
async fn a_standby_refuses_a_standings_book_it_could_not_load() {
    let dir = fresh_dir();
    let to = Standby::open(backend(&dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let records = AccountRecords {
        lease: None,
        records: vec![citadel_internal_service_types::AccountRecord {
            key: AccountRecordKey::DeviceStandings,
            generation: RecordGeneration { lease: 1, seq: 1 },
            bytes: Some(b"garbage".to_vec()),
        }],
        removed: None,
        settled: None,
        another: None,
    };
    let answer = to
        .answer(InternalServiceRequest::ImportAccountRecords {
            request_id: Uuid::new_v4(),
            records,
            lease: LeaseIntent::TakeLease { ttl_ms: 1_000 },
        })
        .await;
    let saved = crate::kernel::p2p_kex::device_standing_store_for(&backend(&dir))
        .unwrap()
        .load()
        .await
        .unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(
        matches!(answer, Some(InternalServiceResponse::HandoverFailure(_))),
        "{answer:?}"
    );
    assert_eq!(saved, None);
}

// The live agent's port: what it exports is its book, what it imports becomes its book.
// Control: make `standings_port`'s save a no-op → the second agent keeps no standing.
#[tokio::test]
async fn the_live_agent_exports_its_standings_and_adopts_the_other_agents() {
    let (from_dir, to_dir) = (fresh_dir(), fresh_dir());
    let from = crate::kernel::handover::kernel_side::standings_port(certified_in(&from_dir).await);
    let receiving = crate::kernel::p2p_kex::standings::DeviceStandings::load(
        crate::kernel::p2p_kex::device_standing_store_for(&backend(&to_dir)).unwrap(),
    )
    .await
    .unwrap();
    let to = crate::kernel::handover::kernel_side::standings_port(receiving.clone());
    let exported = from.stored().await.unwrap();
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    assert_eq!(exported.len(), 1);
    let (key, bytes) = exported.into_iter().next().unwrap();
    assert_eq!(key, AccountRecordKey::DeviceStandings);
    to.write(key, Some(bytes)).await.unwrap();
    assert!(receiving.get(7).is_some());
}
