use super::*;
use crate::kernel::reconnect::{Credentials, Reauth};
use crate::kernel::resume::test_support::credential;
use citadel_internal_service_connector::io_interface::in_memory::InMemoryInterface;
use citadel_internal_service_types::FailureReason;
use citadel_sdk::prelude::{
    default_session_security_settings, CertVerification, ConnectMode, StackedRatchet, UdpMode,
};
use std::time::Duration;
use uuid::Uuid;

/// A shelf whose writes of `stale` take a while, as a slow store's might.
#[derive(Default)]
struct SlowShelf(MemoryShelf);

#[async_trait]
impl SessionShelf for SlowShelf {
    async fn load_all(&self) -> Result<Vec<(u64, Zeroizing<Vec<u8>>)>, String> {
        self.0.load_all().await
    }
    async fn put(&self, cid: u64, record: Zeroizing<Vec<u8>>) -> Result<(), String> {
        if record.as_slice() == b"stale" {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        self.0.put(cid, record).await
    }
    async fn remove(&self, cid: u64) -> Result<(), String> {
        self.0.remove(cid).await
    }
}

async fn settled(shelf: &SlowShelf) -> Vec<(u64, Vec<u8>)> {
    tokio::time::sleep(Duration::from_millis(200)).await;
    let all = shelf.load_all().await.unwrap();
    all.into_iter().map(|(cid, r)| (cid, r.to_vec())).collect()
}

/// Control: apply each change on a task of its own, and the slow write of the stale record
/// lands after the removal asked after it, leaving a session on the shelf that has ended.
#[tokio::test(start_paused = true)]
async fn changes_reach_the_shelf_in_the_order_they_were_asked() {
    let shelf = Arc::new(SlowShelf::default());
    let kept = KeptSessions::start(shelf.clone());
    kept.change(Change::Put(1, Zeroizing::new(b"stale".to_vec())));
    kept.change(Change::Remove(1));
    kept.change(Change::Put(2, Zeroizing::new(b"stale".to_vec())));
    kept.change(Change::Remove(2));
    kept.change(Change::Put(2, Zeroizing::new(b"fresh".to_vec())));
    assert_eq!(settled(&shelf).await, vec![(2, b"fresh".to_vec())]);
}

type Svc = CitadelWorkspaceService<InMemoryInterface, StackedRatchet>;

/// A page closed past its sign-in's lifetime reopens to an account it can name, with why.
///
/// Control: only forget the record, and `GetSessions` names nobody; the page waits its time out.
#[tokio::test]
async fn a_session_whose_time_ran_out_while_closed_is_reported_signed_out() {
    let held = credential(3_600).await;
    let opened = Credentials {
        reauth: Reauth::Resume(held.clone()),
        connect_mode: ConnectMode::Standard { force_login: true },
        udp_mode: UdpMode::Disabled,
        keep_alive_timeout: None,
        session_security_settings: default_session_security_settings(),
        server_password: None,
        connect_request_id: Uuid::new_v4(),
    };
    let shelf = Arc::new(MemoryShelf::default());
    let kept = record::record(held.cid(), "alice", &opened, None).unwrap();
    shelf.put(held.cid(), kept).await.unwrap();

    let transfers = tempfile::tempdir().unwrap();
    let (_connector, svc): (_, Svc) = CitadelWorkspaceService::new_in_memory(
        crate::SERVER_RECONNECT,
        crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
        crate::kernel::requests::file::os_launcher_fake::recording(),
        CertVerification::SelfSignedAccepted,
        crate::tenant_host::for_tests(),
    );
    let svc = svc.with_kept_sessions(shelf.clone());
    restore_kept_sessions(&svc);

    tokio::time::timeout(Duration::from_secs(5), async {
        while !shelf.load_all().await.unwrap().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("the expired record was not taken off the shelf");
    let signed_out = svc.signed_out.list();
    assert_eq!(signed_out.len(), 1);
    assert_eq!(signed_out[0].username, "alice");
    assert_eq!(
        signed_out[0].reason_code,
        Some(FailureReason::ResumeCredentialExpired)
    );
}

/// The installed agent keeps no shelf, yet still remembers which sessions ended in this process: a
/// handover export tells those, its removals, from sessions a restart took (kernel/handover).
///
/// Control: remember only where a shelf is given, and the ended session reads as lost to a restart.
#[tokio::test]
async fn a_session_that_ends_without_a_shelf_is_remembered_as_ended() {
    let transfers = tempfile::tempdir().unwrap();
    let (_connector, svc): (_, Svc) = CitadelWorkspaceService::new_in_memory(
        crate::SERVER_RECONNECT,
        crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
        crate::kernel::requests::file::os_launcher_fake::recording(),
        CertVerification::SelfSignedAccepted,
        crate::tenant_host::for_tests(),
    );
    assert!(svc.kept_sessions.is_none());
    let _pruned = svc.prune_cid_scoped_state(7, None);
    assert!(svc.ended_sessions.ended(7), "signed out here");
    assert!(!svc.ended_sessions.ended(9), "never ended here");
    assert!(!svc.lost_with_a_restart(7), "it ended here: a removal");
    assert!(svc.lost_with_a_restart(9), "gone without ending here");
    // With a shelf (the in-page agent), the shelf is what is kept: nothing is lost to a restart,
    // so a session that is gone is a removal, as it was before.
    // Control: drop the shelf check, and this reads as lost.
    let shelved = svc.with_kept_sessions(Arc::new(MemoryShelf::default()));
    assert!(
        !shelved.lost_with_a_restart(9),
        "a shelf keeps what a restart would take"
    );
}
