use super::*;
use crate::kernel::resume::test_support::credential;
use citadel_sdk::prelude::{default_session_security_settings, SecBuffer};

fn opened_with(reauth: Reauth) -> Credentials {
    Credentials {
        reauth,
        connect_mode: ConnectMode::Standard { force_login: true },
        udp_mode: UdpMode::Disabled,
        keep_alive_timeout: Some(Duration::from_secs(45)),
        session_security_settings: default_session_security_settings(),
        server_password: None,
        connect_request_id: Uuid::new_v4(),
    }
}

/// Control: drop `keep_alive_timeout_ms` from the record, and the restored session reconnects
/// with another keep-alive than the one it was opened with.
#[tokio::test]
async fn a_kept_session_reads_back_as_it_was_opened() {
    let held = credential(3_600).await;
    let bytes = record(
        held.cid(),
        "alice",
        &opened_with(Reauth::Resume(held.clone())),
    )
    .unwrap();
    let kept = read(&bytes).unwrap();
    assert_eq!((kept.cid, kept.username.as_str()), (held.cid(), "alice"));
    assert_eq!(kept.credential.to_stored(), held.to_stored());
    assert!(matches!(kept.credentials.reauth, Reauth::Resume(_)));
    assert_eq!(
        kept.credentials.keep_alive_timeout,
        Some(Duration::from_secs(45))
    );
    assert!(kept.credentials.connect_mode.force_login());
}

#[tokio::test]
async fn only_a_session_holding_a_resume_credential_is_kept() {
    assert!(record(
        7,
        "alice",
        &opened_with(Reauth::Password(SecBuffer::from("pw")))
    )
    .is_none());
    assert!(record(7, "alice", &opened_with(Reauth::NeedsUser("key"))).is_none());
}

#[tokio::test]
async fn a_record_naming_another_account_or_of_another_layout_is_refused() {
    let held = credential(3_600).await;
    let theirs = record(
        held.cid() + 1,
        "alice",
        &opened_with(Reauth::Resume(held.clone())),
    );
    assert!(read(&theirs.unwrap()).is_err());

    let ours = record(held.cid(), "alice", &opened_with(Reauth::Resume(held))).unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&ours).unwrap();
    value["version"] = serde_json::json!(VERSION + 1);
    assert!(read(&serde_json::to_vec(&value).unwrap()).is_err());
    assert!(read(b"not a record").is_err());
}
