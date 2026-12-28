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
        None,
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
        &opened_with(Reauth::Password(SecBuffer::from("pw"))),
        None,
    )
    .is_none());
    assert!(record(7, "alice", &opened_with(Reauth::NeedsUser("key")), None).is_none());
}

#[tokio::test]
async fn a_record_naming_another_account_or_of_another_layout_is_refused() {
    let held = credential(3_600).await;
    let theirs = record(
        held.cid() + 1,
        "alice",
        &opened_with(Reauth::Resume(held.clone())),
        None,
    );
    assert!(read(&theirs.unwrap()).is_err());

    let ours = record(
        held.cid(),
        "alice",
        &opened_with(Reauth::Resume(held)),
        None,
    )
    .unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&ours).unwrap();
    value["version"] = serde_json::json!(VERSION + 1);
    assert!(read(&serde_json::to_vec(&value).unwrap()).is_err());
    assert!(read(b"not a record").is_err());
}

/// A held session's record carries its token hashes, and one that is not held carries no such
/// field: an agent from before held sessions refuses a field it does not know, and reads that
/// record as it always did.
#[tokio::test]
async fn a_held_sessions_token_hashes_are_kept_and_a_session_not_held_keeps_the_layout_it_had() {
    let held = credential(3_600).await;
    let opened = opened_with(Reauth::Resume(held.clone()));
    let hashes = vec![vec![7u8; 32], vec![9u8; 32]];

    let kept = record(held.cid(), "alice", &opened, Some(hashes.clone())).unwrap();
    assert_eq!(read(&kept).unwrap().held_tokens, Some(hashes));

    let plain = record(held.cid(), "alice", &opened, None).unwrap();
    let value: serde_json::Value = serde_json::from_slice(&plain).unwrap();
    assert!(value.get("held_tokens").is_none());
    assert_eq!(read(&plain).unwrap().held_tokens, None);
}

/// Another agent of this device is given a held session's record in the layout a session that
/// is not held has, byte for byte: that is what an agent from before held sessions reads.
#[tokio::test]
async fn a_held_session_is_handed_over_in_the_layout_every_agent_reads() {
    let held = credential(3_600).await;
    let opened = opened_with(Reauth::Resume(held.clone()));
    let kept = record(held.cid(), "alice", &opened, Some(vec![vec![7u8; 32]])).unwrap();
    let plain = record(held.cid(), "alice", &opened, None).unwrap();

    assert_eq!(handed_over(&kept), plain);
    assert_eq!(handed_over(&plain), plain);
    assert_eq!(handed_over(b"not a record").as_slice(), b"not a record");
}

/// The record as agents up to 0.15.39 read it: these fields, and any other refused.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct LayoutBeforeHeldSessions {
    version: u8,
    cid: u64,
    username: String,
    credential: Vec<u8>,
    connect_mode: ConnectMode,
    udp_mode: UdpMode,
    keep_alive_timeout_ms: Option<u64>,
    session_security_settings: SessionSecuritySettings,
    server_password: Option<PreSharedKey>,
}

/// An agent from before held sessions reads what it is handed of a held session, and what is
/// kept of a session that is not held; the record with hashes it refuses, which is why that
/// one stays where it was written.
#[tokio::test]
async fn an_agent_from_before_held_sessions_reads_what_it_is_handed() {
    let held = credential(3_600).await;
    let opened = opened_with(Reauth::Resume(held.clone()));
    let kept = record(held.cid(), "alice", &opened, Some(vec![vec![7u8; 32]])).unwrap();
    let plain = record(held.cid(), "alice", &opened, None).unwrap();
    let reads = |bytes: &[u8]| serde_json::from_slice::<LayoutBeforeHeldSessions>(bytes);

    let handed = reads(&handed_over(&kept)).expect("the record handed over is read");
    assert_eq!((handed.version, handed.cid), (VERSION, held.cid()));
    assert!(reads(&plain).is_ok());
    assert!(reads(&kept).is_err());
}
