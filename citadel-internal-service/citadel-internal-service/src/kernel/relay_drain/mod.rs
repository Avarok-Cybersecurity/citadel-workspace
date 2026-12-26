//! The agent's drain sources (topology P3c): a relay the session should stop using is drained on
//! every live peer connection of that session (`PathControl::drain_relay`), so a call on it moves
//! off make-before-break while it still works and a warm standby on it is released.
//!
//! Sources, each naming the relay by the label (and region) its config gave it:
//! - **A workspace relay an admin disabled or deleted.** Today the window's relay config is the
//!   carrier: a relay the new config no longer names ([`withdrawn`]) is drained, as a policy
//!   change, when the config is remembered (`answer::remember_window_relay`). The workspace TURN
//!   servers the agent holds itself (kernel/workspace_relays) are compared the same way when a
//!   grant is asked for again, and `peer::turn::set_peer_turn` drains what the answer dropped.
//! - **The owned relay pool marking a relay draining.** The pool sends no such signal yet; when it
//!   does, its handler calls [`drain_relays`] with `DrainReason::RelayShuttingDown`.
//! - **An allocation refreshed away or expiring** is the SDK's own source: it drains the route as
//!   soon as a renewal fails or is granted too short a lifetime, with nothing asked of the agent.
//!
//! A relay with no label cannot be named, so it cannot be drained this way; its routes end with
//! its allocation and heal as any lost route does.

use super::requests::peer::turn::relay_identity;
use super::supervisor::Supervisors;
use citadel_internal_service_types::{IceServer, PeerTurnConfig};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{DrainReason, TurnRelayIdentity};

/// The named relays `old` has that `new` does not. `None` for `new` says nothing (a window that
/// sent no relay config), so nothing is withdrawn by it.
pub(crate) fn withdrawn(
    old: Option<&PeerTurnConfig>,
    new: Option<&PeerTurnConfig>,
) -> Vec<TurnRelayIdentity> {
    let (Some(old), Some(new)) = (old, new) else {
        return Vec::new();
    };
    withdrawn_servers(&old.ice_servers, &new.ice_servers)
}

/// The named relays among `old` that `new` no longer names.
pub(crate) fn withdrawn_servers(old: &[IceServer], new: &[IceServer]) -> Vec<TurnRelayIdentity> {
    let kept: Vec<TurnRelayIdentity> = new.iter().filter_map(relay_identity).collect();
    let mut gone: Vec<TurnRelayIdentity> = old
        .iter()
        .filter_map(relay_identity)
        .filter(|relay| !kept.contains(relay))
        .collect();
    gone.dedup();
    gone
}

/// Drains `relays` on every live peer connection of `cid`; how many connections had a route or
/// a warm standby on one of them.
pub(crate) fn drain_relays(
    supervisors: &Supervisors,
    cid: u64,
    relays: &[TurnRelayIdentity],
    reason: DrainReason,
) -> usize {
    if relays.is_empty() {
        return 0;
    }
    let mut drained = 0;
    for (peer, control) in supervisors.path_controls_of(cid) {
        // Every relay is drained, not just the first the route rides.
        let rode = relays
            .iter()
            .filter(|relay| control.drain_relay(relay, reason))
            .count()
            > 0;
        if rode {
            info!(target: "citadel", "[TURN] {cid}: draining the route to {peer} off {relays:?} ({reason:?})");
            drained += 1;
        }
    }
    drained
}

#[cfg(test)]
mod tests;
