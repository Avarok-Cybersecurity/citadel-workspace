//! The plan each attempt of a campaign runs: the connection's, with the newest relay credentials
//! the application has set for the peer since its key exchange.

use citadel_crypt::ratchets::Ratchet;

use citadel_wire::udp_traversal::turn_relay::TurnRelayConfig;

use super::p2p_plan::P2pPlan;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;

/// The plan for the next attempt, with the newest relay credentials the application has set for
/// the peer since (`set_peer_turn_config`): the plan's own are as old as the connection.
pub(crate) fn current_plan<R: Ratchet, T: PlatformOps>(
    plan: &std::sync::Mutex<P2pPlan>,
    session: Option<&CitadelSession<R, T>>,
    peer_cid: u64,
) -> P2pPlan {
    let fresh = session.and_then(|session| set_since(session, peer_cid));
    let mut plan = plan
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if fresh.is_some_and(|fresh| plan.refresh_turn(&fresh)) {
        log::info!(target: "citadel", "P2P attempt to peer {peer_cid} takes newer relay credentials");
    }
    plan.clone()
}

/// The relay a managed link's Turn stage runs on: `planned`, or the newest the application has
/// set for the peer since when it outlives that (`P2pPlan::refresh_turn` says why). Native only:
/// a browser has no managed link, its campaign's plan is refreshed by [`current_plan`].
#[cfg(not(target_family = "wasm"))]
pub(crate) fn stage_turn<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    planned: Option<&TurnRelayConfig>,
) -> Option<TurnRelayConfig> {
    let planned = planned?;
    match set_since(session, peer_cid) {
        Some(fresh) if super::p2p_plan::outlives(&fresh, planned) => {
            log::info!(target: "citadel", "P2P link to peer {peer_cid} takes newer relay credentials");
            Some(TurnRelayConfig::new(fresh.servers, planned.policy))
        }
        _ => Some(planned.clone()),
    }
}

/// The relay the application set for `peer_cid` since the connection's key exchange took its own.
fn set_since<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
) -> Option<TurnRelayConfig> {
    inner_state!(session.state_container)
        .peer_turn_configs
        .get(&peer_cid)
        .cloned()
}
