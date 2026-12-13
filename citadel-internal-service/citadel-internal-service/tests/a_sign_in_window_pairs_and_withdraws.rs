//! A sign-in window (pq-oauth's consent pop-up) pairs from the primary, end to end: two agents
//! and an in-process server, driven through the UI's requests.
//!
//! - The approver is told it is a window and for which app, and refuses to hand a window the
//!   identity; the window is certified by no one and is no device in the primary's list.
//!   Control: drop the handover refusal in `DeviceApproveBegin` → the handover is answered.
//! - It signs in with no password on a RE-VFS root of its own, withdraws itself, and cannot sign
//!   in again; the primary may not withdraw.
//!   Control: skip `own_throwaway_root` in enrol.rs → its sign-in is refused (no RE-VFS key).
//!   Control: skip the `withdraw_this_device` call in `withdraw_own` → the window signs in again.
//!   Control: let any standing through `may_withdraw` → the server's refusal, not the agent's.
//! - Signed in, the window may change nothing of the account (kernel/sign_in/window.rs).
//!   Control: drop the sign-in-window gate in `handle_request` → the revoke handler answers.

use crate::identity;
use crate::pairing;
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{DeviceRole, InternalServiceRequest, InternalServiceResponse};
use identity::p2p::*;
use identity::*;
use pairing::*;
use parking_lot::Mutex;
use std::error::Error;
use std::sync::Arc;
use uuid::Uuid;

const APP: &str = "notes.example";

fn window_begin() -> InternalServiceRequest {
    InternalServiceRequest::DeviceJoinBegin {
        request_id: Uuid::new_v4(),
        label: String::new(),
        tenant_origin: "https://work.avarok.net".into(),
        wake_key_b64: None,
        sign_in_window: Some(APP.into()),
    }
}

fn withdraw(cid: u64) -> InternalServiceRequest {
    InternalServiceRequest::WithdrawOwnDevice {
        request_id: Uuid::new_v4(),
        cid,
    }
}

fn withdrawn(r: InternalServiceResponse) -> Option<String> {
    match r {
        InternalServiceResponse::AccountDeviceWithdrawn(w) => Some(w.device_id_hex),
        _ => None,
    }
}

async fn listed(end: &mut End) -> Result<usize, Box<dyn Error>> {
    let request = InternalServiceRequest::ListAccountDevices {
        request_id: Uuid::new_v4(),
        cid: end.cid,
    };
    Ok(ask(&mut end.sink, &mut end.stream, request, |r| match r {
        InternalServiceResponse::AccountDevices(d) => Some(d.devices.len()),
        _ => None,
    })
    .await??)
}

#[tokio::test]
async fn a_sign_in_window_is_no_device_and_withdraws_itself() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([43; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let mut alice = password_end(agent_a, &server, "alice").await?;
    let (sink, stream) = open(agent_b).await?;
    let mut window = End {
        sink,
        stream,
        cid: 0,
    };

    let offer = ask(
        &mut window.sink,
        &mut window.stream,
        window_begin(),
        offered,
    )
    .await??;
    let handing = approve_begin(alice.cid, &offer, offer.offer_b64.clone(), true);
    let handed = ask(&mut alice.sink, &mut alice.stream, handing, approver_code).await?;
    assert!(handed.unwrap_err().contains("never handed the identity"));
    let begin = approve_begin(alice.cid, &offer, offer.offer_b64.clone(), false);
    let answer = ask(&mut alice.sink, &mut alice.stream, begin, approver_code).await??;
    assert_eq!(
        answer.sign_in_window.as_deref(),
        Some(APP),
        "the approver is told"
    );
    assert_eq!(answer.device_label, "Sign-in for notes.example");
    let hello = join_hello(offer.pairing_id, answer.hello_b64.clone());
    let saw = ask(&mut window.sink, &mut window.stream, hello, joiner_code).await??;
    assert_eq!(saw, answer.short_code);
    let confirm = join_confirm(offer.pairing_id, true);
    ask(&mut window.sink, &mut window.stream, confirm, confirmed).await??;
    let confirm = approve_confirm(alice.cid, answer.pairing_id, true);
    let grant = ask(&mut alice.sink, &mut alice.stream, confirm, granted).await??;
    assert_eq!(
        listed(&mut alice).await?,
        0,
        "a window is no device of the primary's"
    );

    disconnect(&mut alice.sink, &mut alice.stream, alice.cid).await?;
    let request = join_grant(offer.pairing_id, grant.grant_b64.clone());
    let InternalServiceRequest::DeviceJoinGrant { request_id, .. } = &request else {
        unreachable!()
    };
    let request_id = *request_id;
    ask(&mut window.sink, &mut window.stream, request, |r| match r {
        InternalServiceResponse::DeviceJoined(j) => Some(j),
        _ => None,
    })
    .await??;
    window.cid = signed_in(&mut window.stream, request_id).await??.cid;
    assert_eq!(window.cid, alice.cid, "signed in, with no password");
    assert_eq!(standing(&mut window).await?, DeviceRole::SignInWindow);
    let revoke = InternalServiceRequest::RevokeAccountDevice {
        request_id: Uuid::new_v4(),
        cid: window.cid,
        device_id_hex: grant.device_id_hex.clone(),
    };
    let refused = ask(&mut window.sink, &mut window.stream, revoke, |_| None::<()>).await?;
    assert!(refused.unwrap_err().contains("sign-in window for one app"));

    let left = ask(
        &mut window.sink,
        &mut window.stream,
        withdraw(window.cid),
        withdrawn,
    )
    .await??;
    assert_eq!(left, grant.device_id_hex);
    disconnect(&mut window.sink, &mut window.stream, window.cid).await?;
    let again = sign_in(&server.addr, "alice", None);
    let again_id = match &again {
        InternalServiceRequest::Connect { request_id, .. } => *request_id,
        _ => unreachable!(),
    };
    common::send(&mut window.sink, again).await?;
    assert!(
        signed_in(&mut window.stream, again_id).await?.is_err(),
        "a withdrawn window signed in"
    );

    let back = sign_in(&server.addr, "alice", Some(support::PASSWORD));
    let back_id = match &back {
        InternalServiceRequest::Connect { request_id, .. } => *request_id,
        _ => unreachable!(),
    };
    common::send(&mut alice.sink, back).await?;
    signed_in(&mut alice.stream, back_id).await??;
    let refused = ask(
        &mut alice.sink,
        &mut alice.stream,
        withdraw(alice.cid),
        withdrawn,
    )
    .await?;
    assert!(refused.unwrap_err().contains("only a sign-in window"));
    Ok(())
}
