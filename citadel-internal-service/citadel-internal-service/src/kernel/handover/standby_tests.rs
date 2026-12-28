//! The standby over real stores: an install from before handover keeps its layout, exports what
//! it has at generation 0, and another store adopts it byte for byte.

use super::*;
use crate::kernel::identity::{FsIdentityStore, IdentityStore};
use crate::kernel::kept_sessions::MemoryShelf;
use crate::kernel::revfs_seed::{FsRevfsVault, RevfsVaultStore};
use citadel_internal_service_types::{AccountRecords, LeaseIntent, RecordGeneration};
use uuid::Uuid;

fn fresh_dir() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("handover-standby-{}", Uuid::new_v4()))
}

fn backend(dir: &std::path::Path) -> BackendType {
    BackendType::Filesystem(dir.to_string_lossy().into_owned())
}

async fn export(standby: &Standby) -> AccountRecords {
    let request = InternalServiceRequest::ExportAccountRecords {
        request_id: Uuid::new_v4(),
        renew_lease_for_ms: None,
        with_page_values: true,
        with_file_keys: true,
        only_kept_sessions: false,
    };
    match standby.answer(request).await {
        Some(InternalServiceResponse::AccountRecordsExported(done)) => done.records,
        other => panic!("not an export: {other:?}"),
    }
}

#[tokio::test]
async fn an_existing_install_exports_without_a_manifest_and_keeps_its_layout() {
    let dir = fresh_dir();
    FsIdentityStore::new(dir.join("identity"))
        .save(b"identity".to_vec())
        .await
        .unwrap();
    FsRevfsVault::new(dir.join("revfs-vault"))
        .save(Zeroizing::new(vec![9u8; 32]))
        .await
        .unwrap();

    let standby = Standby::open(backend(&dir), Arc::new(MemoryShelf::default()))
        .await
        .unwrap();
    let records = export(&standby).await;
    let found: Vec<_> = records
        .records
        .iter()
        .map(|r| (r.key, r.generation))
        .collect();
    assert_eq!(
        found,
        vec![
            (
                AccountRecordKey::RevfsVault,
                RecordGeneration { lease: 0, seq: 1 }
            ),
            (
                AccountRecordKey::Identity,
                RecordGeneration { lease: 0, seq: 2 }
            ),
        ]
    );
    assert_eq!(records.lease, None);
    let identity = std::fs::read(dir.join("identity").join("identity.json")).unwrap();
    let manifest = dir.join("handover").join("handover.json").exists();
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(
        identity, b"identity",
        "the existing file is where it was, unchanged"
    );
    assert!(manifest, "the manifest is new, beside the records");
}

#[tokio::test]
async fn another_store_adopts_the_records_byte_for_byte() {
    let (from_dir, to_dir) = (fresh_dir(), fresh_dir());
    FsIdentityStore::new(from_dir.join("identity"))
        .save(b"who".to_vec())
        .await
        .unwrap();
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
    let adopted = std::fs::read(to_dir.join("identity").join("identity.json"));
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    assert!(
        matches!(answer, Some(InternalServiceResponse::AccountRecordsImported(ref done)) if done.written == vec![AccountRecordKey::Identity]),
        "{answer:?}"
    );
    assert_eq!(adopted.unwrap(), b"who");
}

#[tokio::test]
async fn a_mailbox_key_pair_moves_to_the_other_agent_and_opens_there() {
    use crate::kernel::mailbox_keys::MailboxKeys;
    use crate::kernel::p2p_kex::mailbox_key_store_for;
    let (from_dir, to_dir) = (fresh_dir(), fresh_dir());
    let made = MailboxKeys::load(mailbox_key_store_for(&backend(&from_dir)).unwrap())
        .await
        .unwrap()
        .public_key_or_create(7, || Ok(Zeroizing::new([5; 64])))
        .await
        .unwrap();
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
    let adopted = MailboxKeys::load(mailbox_key_store_for(&backend(&to_dir)).unwrap())
        .await
        .unwrap();
    let kept = adopted
        .public_key_or_create(7, || panic!("the pair was handed over, not made again"))
        .await;
    let sealed = crate::kernel::multipath::device_crypto::MAILBOX_ITEM
        .seal(&made, b"for alice's device", b"header", [3; 32])
        .unwrap();
    let opened = crate::kernel::multipath::device_crypto::MAILBOX_ITEM.open(
        &adopted.secret(7).await.unwrap(),
        &sealed,
        b"header",
    );
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    assert!(
        matches!(answer, Some(InternalServiceResponse::AccountRecordsImported(ref done)) if done.written == vec![AccountRecordKey::MailboxKey { cid: 7 }]),
        "{answer:?}"
    );
    assert_eq!(kept.unwrap(), made);
    assert_eq!(opened.unwrap(), b"for alice's device");
}

#[path = "standby_standings_tests.rs"]
mod standings;

#[path = "standby_page_values_tests.rs"]
mod page_values;

#[path = "standby_recorded_copy_tests.rs"]
mod recorded_copy;

#[path = "standby_left_by_0_15_39_tests.rs"]
mod left_by_0_15_39;

/// A held session on the shelf leaves in the layout a session that is not held has: an agent
/// from before held sessions refuses a record with a field it does not know, and with that
/// record the whole hand-over.
#[tokio::test]
async fn a_held_session_is_exported_in_the_layout_every_agent_reads() {
    use crate::kernel::reconnect::{Credentials, Reauth};
    use citadel_sdk::prelude::{default_session_security_settings, ConnectMode, UdpMode};
    let held = crate::kernel::resume::test_support::credential(3_600).await;
    let cid = held.cid();
    let opened = Credentials {
        reauth: Reauth::Resume(held),
        connect_mode: ConnectMode::Standard { force_login: true },
        udp_mode: UdpMode::Disabled,
        keep_alive_timeout: None,
        session_security_settings: default_session_security_settings(),
        server_password: None,
        connect_request_id: Uuid::new_v4(),
    };
    let kept = record::record(cid, "alice", &opened, Some(vec![vec![7u8; 32]])).unwrap();
    let plain = record::record(cid, "alice", &opened, None).unwrap();
    let shelf = Arc::new(MemoryShelf::default());
    shelf.put(cid, kept).await.unwrap();

    let dir = fresh_dir();
    let standby = Standby::open(backend(&dir), shelf.clone()).await.unwrap();
    let exported = export(&standby).await;
    let _ = std::fs::remove_dir_all(&dir);
    let session = exported
        .records
        .iter()
        .find(|r| r.key == AccountRecordKey::KeptSession { cid })
        .expect("the kept session is exported");
    assert_eq!(session.bytes.as_deref(), Some(plain.as_slice()));
    // The shelf keeps what it had: the in-page agent starts from it, held.
    let on_shelf = shelf.load_all().await.unwrap();
    assert!(record::read(&on_shelf[0].1).unwrap().held_tokens.is_some());
}

#[path = "standby_held_tests.rs"]
mod held;
