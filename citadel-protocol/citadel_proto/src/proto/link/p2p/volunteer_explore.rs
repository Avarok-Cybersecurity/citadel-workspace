//! Whether a pair asks a volunteer for a tunnel to its peer (`volunteer_route_keep`), and why not
//! when it does not. The answer is logged under `citadel::volunteer` each time it changes, so a pair
//! that never reaches a volunteer shows the gate that held it.

use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::volunteer::{AvoidedVolunteers, LegState, PeerDirectory};
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::PathClasses;

use super::context::P2pLinkContext;
use super::volunteer_route::asks_for_tunnel;
use super::volunteer_vpn::{has_vpn_channel, outside_own_tunnel};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::P2pPath;
use crate::proto::peer::volunteer::hubs::VolunteerHub;
use crate::proto::peer::volunteer::LOG_TARGET;

/// One answer to "ask a volunteer now?".
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Exploring {
    /// The pair is on a path a volunteer does not replace ([`explores_from`]).
    NotFrom(P2pPath),
    /// The peer is the end that asks ([`asks_for_tunnel`]).
    PeerAsks,
    /// The server's plan for the pair permits no class on a volunteer's route.
    PlanForbids,
    /// This session's `PeerRelayUse` is `Never`.
    NotUsing,
    /// No volunteer is worth asking: what this session knows of them and of the peer.
    NoForwarder {
        advertised: usize,
        peer_leg: LegState,
        peer_at_gate: bool,
    },
    Asking {
        forwarder: u64,
        classes: PathClasses,
    },
}

/// Asks the best volunteer for a tunnel to the peer when [`decide`] says so; the requester's
/// limiter paces the attempts. `last`: the previous answer, logged over when this one differs.
pub(crate) fn explore<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &VolunteerHub,
    avoided: &AvoidedVolunteers,
    last: &mut Option<Exploring>,
) {
    let now = decide(ctx, hub, avoided);
    if let Exploring::Asking { forwarder, classes } = now {
        hub.ask_for_tunnel(ctx.peer_cid, forwarder, classes);
    }
    if *last != Some(now) {
        log::debug!(target: LOG_TARGET, "Exploring towards {}: {now:?}", ctx.peer_cid);
        *last = Some(now);
    }
}

/// Asks while the pair is on a path a volunteer may replace (or on one that refuses the VPN it
/// wants, for a volunteer who relays it), this end is the one that asks, this
/// session uses volunteers, the server's plan permits the path, and a volunteer the pair does not avoid serves the peer.
fn decide<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &VolunteerHub,
    avoided: &AvoidedVolunteers,
) -> Exploring {
    let path = ctx.cell.status().path;
    let classes = ctx.cell.class_gates().on(P2pPath::PeerRelay);
    let wanted = ctx.cell.move_slot().vpn_wants().wanted();
    let for_vpn = explores_for_vpn(path, wanted, ctx.cell.vpn_refusal());
    if !explores_from(path) && !for_vpn {
        return Exploring::NotFrom(path);
    }
    if !asks_for_tunnel(ctx.local_cid, ctx.peer_cid) {
        return Exploring::PeerAsks;
    }
    if classes == PathClasses::NONE {
        return Exploring::PlanForbids;
    }
    if !hub.uses_peer_relay() {
        return Exploring::NotUsing;
    }
    let forwarders = hub.forwarders_to(ctx.peer_cid, avoided);
    let relays = |f| {
        has_vpn_channel(ctx.peer_protocol_version, hub, f)
            && hub.relays_vpn(f)
            && outside_own_tunnel(ctx.local_cid, f)
    };
    match forwarder_for(for_vpn, &forwarders, ctx.cell.volunteer_via(), relays) {
        Some(forwarder) => Exploring::Asking { forwarder, classes },
        None => Exploring::NoForwarder {
            advertised: hub.advertised_volunteers(),
            peer_leg: hub.peers.leg(ctx.peer_cid),
            peer_at_gate: hub.peers.at_gate(ctx.peer_cid),
        },
    }
}

/// The paths a route through a volunteer may replace, so worth exploring from: the server relay
/// (an upgrade takes it) and TURN (a sideways move does, §2.7). Not Direct, which costs no one,
/// and not a volunteer's route, which is already one.
pub(crate) fn explores_from(path: P2pPath) -> bool {
    matches!(path, P2pPath::ServerRelay | P2pPath::Turn)
}

/// Whether a pair explores for a volunteer who relays VPN (`relay_remake` may move onto the route
/// found): VPN is wanted and refused, for any reason, on a route that moves sideways.
pub(crate) fn explores_for_vpn(
    path: P2pPath,
    wanted: bool,
    refusal: Option<VpnPathRefusal>,
) -> bool {
    let moves = matches!(path, P2pPath::Turn | P2pPath::PeerRelay);
    moves && wanted && refusal.is_some()
}

/// The volunteer to ask, of `forwarders`, best first. Only a pair that carries this machine's VPN
/// needs one who `relays` it: chats, files and calls go over any, also while a VPN is on.
pub(crate) fn forwarder_for(
    for_vpn: bool,
    forwarders: &[u64],
    on: Option<u64>,
    relays: impl Fn(u64) -> bool,
) -> Option<u64> {
    match for_vpn {
        false => forwarders.first().copied(),
        true => relaying_forwarder(forwarders, on, relays),
    }
}

/// The first of `forwarders`, best first, that `relays` VPN and is not the volunteer `on` the
/// route now.
pub(crate) fn relaying_forwarder(
    forwarders: &[u64],
    on: Option<u64>,
    relays: impl Fn(u64) -> bool,
) -> Option<u64> {
    forwarders
        .iter()
        .copied()
        .find(|&f| Some(f) != on && relays(f))
}

#[cfg(test)]
#[path = "volunteer_explore_tests.rs"]
mod tests;
