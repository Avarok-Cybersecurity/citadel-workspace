//! A WebRTC pair's warm standby (topology P3c over WebRTC): once the pair's route is direct, both
//! ends open a relay-only route beside it, prove it and keep it carrying nothing, so a lost direct
//! route is replaced by it at once (`state_container::live_standby`) instead of by the server
//! relay. A browser runs no link manager, so it has no standby a move left behind: this is how
//! it gets one.
//!
//! Both ends exchange whether they want one on [`WEBRTC_STANDBY`] once per attached route, and
//! open it only when both do. Each end decides from what it sees; the exchange is what makes the
//! two decisions one.

use std::future::Future;

use netbeam::sync::network_endpoint::NetworkEndpoint;

use super::coordination::WEBRTC_STANDBY;
use super::p2p_outcome::PathStage;
use super::p2p_path::P2pPath;
use super::p2p_plan::P2pPlan;
use super::webrtc_path::transports::PathTransport;
use crate::constants::{protocol_version_at_least, PROTOCOL_VERSION, WEBRTC_STANDBY_SINCE};

/// Whether this pair exchanges standby wishes at all: it speaks WebRTC and both ends are at the
/// release that keeps a standby. The same on both ends, so neither waits on an exchange the
/// other never makes.
pub(crate) fn exchanges(transport: &PathTransport, peer_protocol_version: Option<u32>) -> bool {
    exchanges_between(transport, Some(*PROTOCOL_VERSION), peer_protocol_version)
}

fn exchanges_between(transport: &PathTransport, own: Option<u32>, peer: Option<u32>) -> bool {
    matches!(transport, PathTransport::WebRtc { .. })
        && [own, peer]
            .into_iter()
            .all(|version| protocol_version_at_least(version, WEBRTC_STANDBY_SINCE))
}

/// The plan of a standby attempt: `plan`'s relay steps alone. `None` when it has none.
pub(crate) fn standby_plan(plan: &P2pPlan) -> Option<P2pPlan> {
    plan_of(plan, |stage| stage == PathStage::Turn)
}

/// `plan` with only the steps whose stage `keep` accepts. `None` when none is left.
pub(crate) fn plan_of(plan: &P2pPlan, keep: impl Fn(PathStage) -> bool) -> Option<P2pPlan> {
    let steps: Vec<_> = plan
        .steps
        .iter()
        .filter(|timed| keep(timed.step.stage()))
        .cloned()
        .collect();
    (!steps.is_empty()).then(|| P2pPlan {
        steps,
        ..plan.clone()
    })
}

/// Whether this end wants a standby beside a route on `path`: only a direct route is kept a
/// relayed one, and only when the plan has a relay to keep it on.
pub(crate) fn wants(path: P2pPath, has_relay: bool) -> bool {
    path == P2pPath::Direct && has_relay
}

/// Asks the peer whether both want a standby, and runs `open` when both do. Once per attached
/// route; its caller's other branches decide when the route is over.
pub(crate) async fn agree_and_open<F: Future<Output = bool>>(
    app: &NetworkEndpoint,
    peer_cid: u64,
    wanted: bool,
    open: impl FnOnce() -> F,
) {
    let both = match app.on(WEBRTC_STANDBY).sync_exchange_payload(wanted).await {
        Ok(peer_wants) => wanted && peer_wants,
        Err(err) => {
            log::warn!(target: "citadel", "The standby exchange with peer {peer_cid} failed ({err}); keeping none");
            false
        }
    };
    if !both {
        return;
    }
    match open().await {
        true => {
            log::info!(target: "citadel", "A relayed standby route to peer {peer_cid} is open beside the direct one")
        }
        false => {
            log::warn!(target: "citadel", "No relayed standby route to peer {peer_cid} opened; a lost direct route falls back to the server relay")
        }
    }
}

#[cfg(test)]
#[path = "p2p_standby_open_tests.rs"]
mod tests;
