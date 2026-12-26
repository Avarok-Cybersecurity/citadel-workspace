//! Which kept session another agent of this device sends is signed in here.

use super::*;
use crate::kernel::reconnect::{Credentials, Reauth};
use crate::kernel::resume::test_support::{credential, credential_accepted_at};
use citadel_internal_service_connector::io_interface::in_memory::InMemoryInterface;
use citadel_sdk::prelude::{
    default_session_security_settings, CertVerification, ConnectMode, ResumeCredential,
    StackedRatchet, UdpMode,
};
use uuid::Uuid;

fn kept(held: ResumeCredential) -> Zeroizing<Vec<u8>> {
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
    record::record(cid, "alice", &opened, None).unwrap()
}

#[tokio::test]
async fn a_session_is_of_the_account_it_is_filed_under() {
    let session = record::read(&kept(credential(3_600).await)).unwrap();
    let cid = session.cid;
    assert!(is_filed_right(&session, cid, Some("alice")));
    assert!(is_filed_right(&session, cid, None));
    assert!(!is_filed_right(&session, cid + 1, None));
    assert!(!is_filed_right(&session, cid, Some("bob")));
}

#[tokio::test]
async fn one_that_ran_out_is_not_taken_and_signs_nobody_out() {
    let transfers = tempfile::tempdir().unwrap();
    let (_connector, svc): (
        _,
        CitadelWorkspaceService<InMemoryInterface, StackedRatchet>,
    ) = CitadelWorkspaceService::new_in_memory(
        crate::SERVER_RECONNECT,
        crate::BrowserTransferRoot::at(transfers.path().to_path_buf()),
        crate::kernel::requests::file::os_launcher_fake::recording(),
        CertVerification::SelfSignedAccepted,
        crate::tenant_host::for_tests(),
    );
    let port = LiveSessions(svc.clone());
    let expired = kept(credential(3_600).await);
    let good = kept(credential_accepted_at(3_600, wall_clock_ms()).await);
    let key = AccountRecordKey::KeptSession { cid: 7 };
    assert!(port.keeps_own(key, &expired).await.is_some());
    assert_eq!(port.keeps_own(key, &good).await, None);
    assert!(svc.signed_out.list().is_empty());
}
