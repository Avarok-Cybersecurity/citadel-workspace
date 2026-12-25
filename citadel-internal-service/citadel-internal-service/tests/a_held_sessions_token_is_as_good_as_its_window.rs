//! A window that has a session may hold it for a token (`HoldSession`), and a claim, which shows
//! nothing, is enough to have it. The token joins the session either way; it is a sign-in only
//! where the window it was given to had signed in.

use crate::identity::p2p::*;
use crate::identity::*;
use crate::pairing::certificates::certify_wake;
use crate::pairing::windows::{manage_connection, token_of};
use crate::pairing::*;
use crate::support;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    AttachProof, ConfigCommand, DeviceJoinOffer, DevicePairingRefusal, InternalServiceResponse,
};
use parking_lot::Mutex;
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;

const WAKE: u8 = 7;

/// The page came back: nothing but `cid` and what it kept.
async fn another(agent: SocketAddr, cid: u64) -> Result<End, Box<dyn Error>> {
    let (sink, stream) = open(agent).await?;
    Ok(End { sink, stream, cid })
}

async fn joins(end: &mut End, token: Vec<u8>) -> Result<Vec<u8>, Box<dyn Error>> {
    let joins = ConfigCommand::AttachSession {
        session_cid: end.cid,
        proof: AttachProof::Token(token),
        security_key: false,
    };
    token_of(end, joins).await
}

/// Why a device is not approved from here, `None` where it is.
async fn approving(
    end: &mut End,
    offer: &DeviceJoinOffer,
) -> Result<Option<Option<DevicePairingRefusal>>, Box<dyn Error>> {
    let begin = approve_begin(end.cid, offer, offer.offer_b64.clone(), false);
    common::send(&mut end.sink, begin).await?;
    expect(&mut end.stream, |r| match r {
        InternalServiceResponse::DevicePairingFailure(refused) => Some(Some(refused.reason)),
        InternalServiceResponse::DeviceApproveShortCode(_) => Some(None),
        _ => None,
    })
    .await
}

#[tokio::test]
async fn a_held_sessions_token_is_as_good_as_its_window() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([43; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let first = password_end(agent_a, &server, "alice").await?;
    let cid = first.cid;
    drop(first);
    let (mut sink, mut stream) = open(agent_b).await?;
    let offer = ask(&mut sink, &mut stream, join_begin(), offered).await??;
    let hold = || ConfigCommand::HoldSession { session_cid: cid };

    let mut claimed = another(agent_a, cid).await?;
    let claim = ConfigCommand::ClaimSession {
        session_cid: cid,
        only_if_orphaned: false,
    };
    manage_connection(&mut claimed, claim).await?;
    let unproven = token_of(&mut claimed, hold()).await?;
    let mut back = another(agent_a, cid).await?;
    let again = joins(&mut back, unproven).await?;
    let mut later = another(agent_a, cid).await?;
    let _token = joins(&mut later, again).await?;
    for (end, which) in [(&mut back, "unproven"), (&mut later, "presented again")] {
        let certified = certify_wake(end, WAKE).await?;
        assert!(certified.is_err(), "{which}: a wake key was certified");
        let refused = approving(end, &offer).await?;
        let needed = Some(Some(DevicePairingRefusal::SignInNeeded));
        assert_eq!(refused, needed, "{which}: a device was approved");
    }

    let signs_in = ConfigCommand::AttachSession {
        session_cid: cid,
        proof: AttachProof::Password(support::PASSWORD.into()),
        security_key: false,
    };
    manage_connection(&mut later, signs_in).await?;
    let proven = token_of(&mut later, hold()).await?;
    drop((claimed, back, later));
    let mut reloaded = another(agent_a, cid).await?;
    let _token = joins(&mut reloaded, proven).await?;
    let certified = certify_wake(&mut reloaded, WAKE).await?;
    assert!(certified.is_ok(), "after a reload: {certified:?}");
    let refused = approving(&mut reloaded, &offer).await?;
    assert_eq!(refused, None, "after a reload");
    Ok(())
}
