//! A device joins an account on a workspace that asks a human check (Turnstile) of every fresh
//! sign-in, with no token: its enrolment and its password-less sign-in are never asked (the
//! SDK's `AUTH_DEVICE_START` needs an enrolled device key, which no guesser holds), so the main
//! app's device sign-in works there unchanged.
//!
//! Control: ask the check in the SDK's device sign-in (`pq_sign_in::device::on_start`) → the
//! device is refused at its sign-in.

use crate::identity;
use crate::pairing;
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::pq::{turnstile, GOOD_TOKEN};
use citadel_internal_service_types::{DeviceRole, InternalServiceRequest, InternalServiceResponse};
use identity::p2p::End;
use identity::*;
use pairing::*;
use parking_lot::Mutex;
use std::error::Error;
use std::sync::Arc;
use uuid::Uuid;

/// Registers "alice" and signs her in, each with its own token (a Turnstile token is single use),
/// as the window does: a registration's own connect-after-register carries no token.
async fn admitted_account(alice: &mut End, server: &str) -> Result<u64, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let register = InternalServiceRequest::Register {
        resume_lifetime_s: None,
        request_id,
        server_addr: server.to_string(),
        full_name: "Alice".into(),
        username: "alice".into(),
        proposed_password: support::PASSWORD.as_bytes().to_vec().into(),
        connect_after_register: false,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
        admission_token: Some(GOOD_TOKEN.into()),
    };
    common::send(&mut alice.sink, register).await?;
    support::expect(&mut alice.stream, |r| match r {
        InternalServiceResponse::RegisterSuccess(s) if s.request_id == Some(request_id) => Some(()),
        InternalServiceResponse::RegisterFailure(f) => panic!("not registered: {}", f.message),
        _ => None,
    })
    .await?;
    let mut connect = sign_in(server, "alice", Some(support::PASSWORD));
    let InternalServiceRequest::Connect {
        request_id,
        admission_token,
        ..
    } = &mut connect
    else {
        unreachable!()
    };
    *admission_token = Some(GOOD_TOKEN.into());
    let request_id = *request_id;
    common::send(&mut alice.sink, connect).await?;
    Ok(signed_in(&mut alice.stream, request_id).await??.cid)
}

#[tokio::test]
async fn a_device_joins_a_guarded_workspace_with_no_token() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let seed = Arc::new(Mutex::new([44; 32]));
    let server = spawn_challenge_server_admitting(None, seed, Some(turnstile())).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let (sink, stream) = open(agent_a).await?;
    let mut alice = End {
        sink,
        stream,
        cid: 0,
    };
    alice.cid = admitted_account(&mut alice, &server.addr).await?;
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
    let InternalServiceRequest::DeviceJoinGrant { request_id, .. } = &request else {
        unreachable!()
    };
    let request_id = *request_id;
    ask(&mut phone.sink, &mut phone.stream, request, |r| match r {
        InternalServiceResponse::DeviceJoined(j) => Some(j),
        _ => None,
    })
    .await??;
    phone.cid = signed_in(&mut phone.stream, request_id).await??.cid;
    assert_eq!(phone.cid, alice.cid, "signed in, never asked the check");
    assert_eq!(standing(&mut phone).await?, DeviceRole::Certified);
    Ok(())
}
