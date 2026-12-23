//! The path half of a peer key exchange: each peer's offer, and the plan the server stamps.
//!
//! Each Kex stage carries a [`KexPath`]. Stage0 (Alice) carries Alice's [`PathOffer`]. Stage1
//! (Bob) carries Alice's offer, echoed, and Bob's. Stage2 (Alice) carries Alice's offer and Bob's,
//! echoed. The server relaying Stage1 and Stage2, holding both offers, stamps the pair's
//! [`EffectivePlan`] into each from the same inputs: its policy, both offers, and the pair's NAT
//! feasibility. So Alice (reading Stage1) and Bob (reading Stage2) execute the same plan.
//!
//! A server with no path policy stamps no plan, and both peers plan alone (`p2p_plan::plan_p2p`).
//! Pure: no I/O.

use crate::constants::{protocol_version_at_least, PEER_RELAY_SINCE};
use citadel_types::proto::{
    effective_plan, EffectivePlan, PairFeasibility, PathKind, PathOffer, PathPolicy,
    PathRestrictions,
};
use citadel_wire::nat_identification::NatType;
use citadel_wire::udp_traversal::turn_relay::{TurnPolicy, TurnRelayConfig};
use serde::{Deserialize, Serialize};

/// The path half of one Kex stage.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct KexPath {
    /// The offer of the peer that sent Stage0.
    pub initiator: Option<PathOffer>,
    /// The offer of the peer that answered with Stage1.
    pub responder: Option<PathOffer>,
    /// The pair's plan, as the server stamped it. A peer never sets it; the server overwrites it.
    pub plan: Option<EffectivePlan>,
}

/// Paths this build can never be an end of. A browser cannot run QUIC over a volunteer's tunnel,
/// so it refuses PeerRelay in every offer (VOLUNTEER-RELAY.md §2.8, V6); it may still forward.
#[cfg(target_family = "wasm")]
const BUILD_REFUSES: &[PathKind] = &[PathKind::PeerRelay];
#[cfg(not(target_family = "wasm"))]
const BUILD_REFUSES: &[PathKind] = &[];

/// This peer's offer for an attempt, from the TURN config the application supplied for it.
pub(crate) fn local_offer(turn: Option<&TurnRelayConfig>) -> PathOffer {
    offer_refusing(BUILD_REFUSES, turn)
}

/// The offer of a build that refuses `build_refuses`. A `RelayOnly` config also refuses the paths
/// that reveal this peer's address to the other: Direct, and PeerRelay (whose forwarder learns
/// both).
fn offer_refusing(build_refuses: &[PathKind], turn: Option<&TurnRelayConfig>) -> PathOffer {
    let mut refused = build_refuses.to_vec();
    if turn.is_some_and(|cfg| cfg.policy == TurnPolicy::RelayOnly) {
        refused.extend([PathKind::Direct, PathKind::PeerRelay]);
    }
    PathOffer {
        restrictions: PathRestrictions::denying(&refused).expect("the server relay is not refused"),
        turn_ready: turn.is_some(),
    }
}

/// Server: the path half to relay. When the stage carries both offers and the server has a
/// policy, the pair's plan is stamped from them and `pair` (the pair's feasibility, `None` when
/// it cannot be told, e.g. the target's session is gone); otherwise any plan is cleared, so a
/// peer can never forge one.
pub(crate) fn stamp(
    policy: Option<&PathPolicy>,
    path: Option<KexPath>,
    pair: impl FnOnce() -> Option<PairFeasibility>,
) -> Option<KexPath> {
    let mut path = path?;
    path.plan = match (policy, path.initiator, path.responder) {
        (Some(policy), Some(a), Some(b)) => pair().map(|pair| effective_plan(policy, &a, &b, pair)),
        _ => None,
    };
    Some(path)
}

/// Server: the pair's feasibility from the NATs and protocol versions the two sessions reported.
/// Every build decides it the same way; a test build that called every pair direct would stamp
/// that plan for production clients too. Volunteer relaying is permitted only when both ends are
/// at `PEER_RELAY_SINCE`: a node from before never sees a plan naming it, and an end that cannot
/// take part (a browser, a RelayOnly config) refuses it in its own offer (VOLUNTEER-RELAY.md §2.8).
pub(crate) fn pair_feasibility(
    sender: &NatType,
    target: &NatType,
    versions: [Option<u32>; 2],
) -> PairFeasibility {
    PairFeasibility {
        direct: sender.stun_compatible(target),
        peer_relay: all_at_peer_relay_gate(versions),
    }
}

/// Whether every one of `versions` is at `PEER_RELAY_SINCE`; an unknown version is not.
pub(crate) fn all_at_peer_relay_gate(versions: [Option<u32>; 2]) -> bool {
    versions
        .iter()
        .all(|v| protocol_version_at_least(*v, PEER_RELAY_SINCE))
}

/// Peer: the plan to execute from a received stage, if the server stamped one.
pub(crate) fn stamped_plan(path: Option<&KexPath>) -> Option<EffectivePlan> {
    path?.plan.clone()
}

#[cfg(test)]
#[path = "kex_path_tests.rs"]
mod tests;
