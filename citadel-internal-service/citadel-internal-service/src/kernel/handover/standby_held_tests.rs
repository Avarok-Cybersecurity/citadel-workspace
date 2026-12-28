//! Objects held for peers, in a browser that has an account the installed agent has another of.

use super::*;
use crate::kernel::handover::roots_support::agent_over;
use citadel_internal_service_types::{KeptFilesAnswer, KeptFilesStep};
use citadel_io::tokio::sync::mpsc::{channel, unbounded_channel};
use citadel_sdk::prelude::{ObjectId, TransferType, VirtualObjectMetadata};

const ALICE: u64 = 7;
const PAT: u64 = 9;

async fn holds_an_object(accounts: &PersistenceHandler<StackedRatchet, StackedRatchet>) {
    let (groups, coming) = channel(1);
    groups.send(b"pats".to_vec()).await.unwrap();
    drop(groups);
    let metadata = VirtualObjectMetadata {
        name: "object".into(),
        date_created: String::new(),
        author: String::new(),
        plaintext_length: 4,
        group_count: 1,
        object_id: ObjectId(0),
        cid: PAT,
        transfer_type: TransferType::RemoteEncryptedVirtualFilesystem {
            virtual_path: "/pats.bin".into(),
            security_level: Default::default(),
        },
    };
    let (at, _where_to) = unbounded_channel();
    let accounts: &dyn Accounts = accounts;
    accounts.store(coming, &metadata, at).await.unwrap();
}

async fn offered(standby: &Standby) -> usize {
    let (request_id, step) = (Uuid::new_v4(), KeptFilesStep::List);
    let asked = InternalServiceRequest::KeptFiles { request_id, step };
    match standby.answer(asked).await {
        Some(InternalServiceResponse::KeptFiles(kept)) => match kept.answer {
            KeptFilesAnswer::Files(files) => files.len(),
            other => panic!("not a list: {other:?}"),
        },
        other => panic!("not a list: {other:?}"),
    }
}

#[tokio::test]
async fn they_stay_with_an_account_that_is_left_apart() {
    let dir = tempfile::tempdir().unwrap();
    let browser = agent_over(ME, backend(dir.path())).await;
    browser.has(ALICE, &[1]).await;
    holds_an_object(&browser.accounts).await;
    let standby = Standby::open(backend(dir.path()), Arc::new(MemoryShelf::default()));
    let standby = standby.await.unwrap();
    assert_eq!(offered(&standby).await, 1);

    let mut copy = export(&standby).await;
    copy.records.clear();
    copy.another = Some(vec![ALICE]);
    let request_id = Uuid::new_v4();
    let lease = LeaseIntent::FollowLease;
    let _followed = standby
        .answer(InternalServiceRequest::ImportAccountRecords {
            request_id,
            records: copy,
            lease,
        })
        .await;
    assert_eq!(offered(&standby).await, 0);
    drop(standby);
    let again = Standby::open(backend(dir.path()), Arc::new(MemoryShelf::default()));
    assert_eq!(offered(&again.await.unwrap()).await, 0, "remembered");
}
