//! A window that only claimed a session may not give the account to another device. Refusing it
//! ends nothing: once the person signed in at that window, the same request goes on.

use crate::identity::p2p::*;
use crate::identity::*;
use crate::pairing::windows::manage_connection;
use crate::pairing::*;
use crate::support;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    AttachProof, ConfigCommand, DevicePairingRefusal, InternalServiceResponse,
};
use parking_lot::Mutex;
use std::error::Error;
use std::sync::Arc;

#[tokio::test]
async fn a_claimed_window_signs_in_before_it_adds_a_device() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([43; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let first = password_end(agent_a, &server, "alice").await?;
    let cid = first.cid;
    drop(first);
    let (mut sink, mut stream) = open(agent_b).await?;
    let offer = ask(&mut sink, &mut stream, join_begin(), offered).await??;

    let (sink_a, stream_a) = open(agent_a).await?;
    let mut claimed = End {
        sink: sink_a,
        stream: stream_a,
        cid,
    };
    let claim = ConfigCommand::ClaimSession {
        session_cid: cid,
        only_if_orphaned: false,
    };
    manage_connection(&mut claimed, claim).await?;
    let begin = || approve_begin(cid, &offer, offer.offer_b64.clone(), false);
    common::send(&mut claimed.sink, begin()).await?;
    let refused = expect(&mut claimed.stream, |r| match r {
        InternalServiceResponse::DevicePairingFailure(refused) => Some(Some(refused)),
        InternalServiceResponse::DeviceApproveShortCode(_) => Some(None),
        _ => None,
    })
    .await?;
    let refused = refused.expect("a claimed window began to add a device");
    assert_eq!(refused.reason, Some(DevicePairingRefusal::SignInNeeded));

    let joins = ConfigCommand::AttachSession {
        session_cid: cid,
        proof: AttachProof::Password(support::PASSWORD.into()),
        security_key: false,
    };
    manage_connection(&mut claimed, joins).await?;
    ask(
        &mut claimed.sink,
        &mut claimed.stream,
        begin(),
        approver_code,
    )
    .await??;
    Ok(())
}
