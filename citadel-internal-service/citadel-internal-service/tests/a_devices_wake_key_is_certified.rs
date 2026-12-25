//! A device's certificate vouches for its push wake key, end to end: the primary certifies its
//! own, a new device's rides in its pairing offer, and the page reads each back with
//! `GetDeviceCertificate` to attach to its push registration. The checks here are the
//! workspace server's own (`verify_wake_key`), run on what the agent hands the page.
//!
//! - The primary certifies its own wake key; the server's check accepts it and refuses a key
//!   nobody certified.
//!   Control: make `wake::certify` vouch for a fixed other key → the certified key is refused.
//! - The joined device's certificate names the wake key its page handed `DeviceJoinBegin`.
//!   Control: pass `None` as the digest in `join::begin` → `NoWakeKey`.
//! - Only the primary certifies: the joined device's `CertifyWakeKey` is refused.
//!   Control: let `wake::certify` accept a `Certified` standing → the request succeeds.
//! - A window that came back by itself is given the certificate made before, and for another wake
//!   key is told to wait for the next sign-in; that sign-in is enough.

use crate::identity;
use crate::pairing;
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    AccountDevicesRefusal, AttachProof, ConfigCommand, InternalServiceRequest,
    InternalServiceResponse,
};
use citadel_user::device_cert_wake::{verify_wake_key, WakeKeyRefusal};
use identity::p2p::*;
use identity::*;
use pairing::certificates::*;
use pairing::windows::manage_connection;
use pairing::*;
use parking_lot::Mutex;
use std::error::Error;
use std::sync::Arc;
use uuid::Uuid;

#[tokio::test]
async fn each_devices_certificate_vouches_for_its_own_wake_key() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([43; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let mut alice = password_end(agent_a, &server, "alice").await?;

    let before = certificate(&mut alice).await?;
    assert!(
        before.is_err(),
        "a primary holds no certificate before it certifies one"
    );
    let own = certify_wake(&mut alice, PRIMARY_WAKE).await??;
    // The primary's own certificate names the root's key: the identity the server pinned.
    let identity_key = own.device_key.clone();
    let check = |cert: &_, wake: u8| {
        verify_wake_key(cert, &identity_key, None, &own.device_id, &wake_key(wake))
    };
    check(&own, PRIMARY_WAKE).expect("the primary's certified wake key");
    assert_eq!(
        check(&own, STRANGER_WAKE),
        Err(WakeKeyRefusal::OtherWakeKey)
    );
    assert_eq!(
        certificate(&mut alice).await??,
        own,
        "GetDeviceCertificate reads it back"
    );

    let (sink, stream) = open(agent_b).await?;
    let mut phone = End {
        sink,
        stream,
        cid: 0,
    };
    let drop_box = DropBox::default();
    let (join_id, approve_id, _, _) = answered(&mut alice, &mut phone, &drop_box, false).await?;
    let confirm = join_confirm(join_id, true);
    ask(&mut phone.sink, &mut phone.stream, confirm, confirmed).await??;
    let confirm = approve_confirm(alice.cid, approve_id, true);
    let grant = ask(&mut alice.sink, &mut alice.stream, confirm, granted).await??;
    disconnect(&mut alice.sink, &mut alice.stream, alice.cid).await?;
    let request = join_grant(join_id, grant.grant_b64);
    let request_id = match &request {
        InternalServiceRequest::DeviceJoinGrant { request_id, .. } => *request_id,
        _ => unreachable!(),
    };
    ask(&mut phone.sink, &mut phone.stream, request, |r| match r {
        InternalServiceResponse::DeviceJoined(j) => Some(j),
        _ => None,
    })
    .await??;
    phone.cid = signed_in(&mut phone.stream, request_id).await??.cid;

    let at_phone = certificate(&mut phone).await??;
    assert_eq!(hex::encode(at_phone.device_id), grant.device_id_hex);
    let phone_id = at_phone.device_id;
    verify_wake_key(
        &at_phone,
        &identity_key,
        None,
        &phone_id,
        &wake_key(JOINER_WAKE),
    )
    .expect("the wake key the phone's page offered");
    assert_eq!(
        verify_wake_key(
            &at_phone,
            &identity_key,
            None,
            &phone_id,
            &wake_key(STRANGER_WAKE)
        ),
        Err(WakeKeyRefusal::OtherWakeKey),
        "an uncertified wake key"
    );
    let refused = certify_wake(&mut phone, STRANGER_WAKE).await?;
    assert!(refused.unwrap_err().contains("only the primary"));
    Ok(())
}

#[tokio::test]
async fn a_window_that_came_back_waits_for_a_sign_in_to_certify_another_key(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([43; 32]))).await?;
    let (agent, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let mut first = password_end(agent, &server, "alice").await?;
    let made = certify_wake(&mut first, PRIMARY_WAKE).await??;
    let cid = first.cid;
    drop(first);

    let (sink, stream) = open(agent).await?;
    let mut back = End { sink, stream, cid };
    let claim = ConfigCommand::ClaimSession {
        session_cid: cid,
        only_if_orphaned: false,
    };
    manage_connection(&mut back, claim).await?;
    assert_eq!(certify_wake(&mut back, PRIMARY_WAKE).await??, made);

    let request_id = Uuid::new_v4();
    let other = InternalServiceRequest::CertifyWakeKey {
        request_id,
        cid,
        wake_key_b64: wake_key_b64(STRANGER_WAKE),
    };
    common::send(&mut back.sink, other).await?;
    let refused = expect(&mut back.stream, |r| match r {
        InternalServiceResponse::AccountDevicesFailure(f) if f.request_id == Some(request_id) => {
            Some(f)
        }
        _ => None,
    })
    .await?;
    assert_eq!(refused.reason, Some(AccountDevicesRefusal::SignInNeeded));
    assert_eq!(
        certificate(&mut back).await??,
        made,
        "the certificate changed"
    );

    let attach = ConfigCommand::AttachSession {
        session_cid: cid,
        proof: AttachProof::Password(support::PASSWORD.into()),
        security_key: false,
    };
    manage_connection(&mut back, attach).await?;
    let next = certify_wake(&mut back, STRANGER_WAKE).await??;
    assert_ne!(next, made);
    Ok(())
}
