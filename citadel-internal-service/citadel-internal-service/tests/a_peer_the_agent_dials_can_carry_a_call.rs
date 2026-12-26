//! A peer the agent dials can carry a call.
//!
//! The browser opens its server link with UDP off and dials peers with it on, because a call's
//! media needs a datagram path and nothing else does. A supervisor that dialled with the
//! server link's mode brought every peer up with no UDP path, and every call over a link the
//! agent dialled failed with "no usable UDP path".

use crate::supervised;
use crate::support;

use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::InternalServiceResponse;
use std::error::Error;
use supervised::call::open_call;
use supervised::{interest, pair};
use support::expect;
use uuid::Uuid;

#[tokio::test(flavor = "multi_thread")]
async fn a_peer_the_agent_dials_can_carry_a_call() -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Some(AGENT_SUPERVISOR), None).await?;
    let (a, b) = (pair.a.cid, pair.b.cid);
    common::send(&mut pair.a.sink, interest(a, b, Uuid::new_v4())).await?;
    expect(&mut pair.a.stream, |r| {
        matches!(r, InternalServiceResponse::PeerConnectSuccess(s) if s.peer_cid == b).then_some(())
    })
    .await?;
    open_call(&mut pair.a, b)
        .await
        .map_err(|why| format!("over the agent's dial: {why}").into())
}
