//! What each end of a pair brings to a sideways move, and the move both compute from the two
//! (step 2 of `moves`).

use citadel_link::PathStage;
use serde::{Deserialize, Serialize};

use super::super::direct::Families;
use crate::proto::peer::p2p_move_ipv6::MoveAsk;
use crate::proto::peer::p2p_path::P2pPath;
use citadel_types::proto::{Family, RelayClass};
use citadel_wire::udp_traversal::turn_relay::{TurnRelayConfig, TurnServerCredential};

/// A path as the two ends name it to each other.
#[derive(Serialize, Deserialize, Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Leg {
    Direct,
    Turn,
    ServerRelay,
    /// Only ever named between two ends at `PEER_RELAY_SINCE`: no other end is on it or asks
    /// for it, so an older peer never reads this variant.
    PeerRelay,
    /// A direct route over IPv6, asked for from a direct route over IPv4 or a relay
    /// (`family_move`). This and the two below are only ever asked for, never where a route is
    /// (that is `Direct`), and only between two ends at `PEER_IPV6_MOVE_SINCE`, so an older peer
    /// never reads them.
    DirectIpv6,
    /// A direct route over IPv4: the way back from IPv6, or a breach's try before a relay.
    DirectIpv4,
    /// No move of this end's own, and it holds IPv6 back: the other end's ask cannot move it
    /// onto IPv6.
    HoldsIpv6,
    /// A TURN route made again on our relays alone, asked for from one on a third party's or a
    /// volunteer's that may not carry VPN (`relay_remake`). Only ever asked for, and only between
    /// two ends at `RELAY_CLASS_SINCE` (from a volunteer's, at `VOLUNTEER_VPN_SINCE`).
    TurnOurs,
}

impl Leg {
    pub(crate) fn of(path: P2pPath) -> Self {
        match path {
            P2pPath::Direct => Leg::Direct,
            P2pPath::Turn => Leg::Turn,
            P2pPath::ServerRelay => Leg::ServerRelay,
            P2pPath::PeerRelay => Leg::PeerRelay,
        }
    }

    /// Where a move asked for goes.
    pub(crate) fn asked(ask: MoveAsk) -> Self {
        match ask {
            MoveAsk::To(path) => Leg::of(path),
            MoveAsk::DirectOver(Family::V6) => Leg::DirectIpv6,
            MoveAsk::DirectOver(Family::V4) => Leg::DirectIpv4,
            MoveAsk::OurRelay => Leg::TurnOurs,
        }
    }

    /// What this end says it asks for: its ask, or that it holds IPv6 when it asks nothing.
    pub(crate) fn named(ask: Option<MoveAsk>, ipv6_held: bool) -> Option<Self> {
        match (ask, ipv6_held) {
            (Some(ask), _) => Some(Leg::asked(ask)),
            (None, true) => Some(Leg::HoldsIpv6),
            (None, false) => None,
        }
    }
}

/// What each end brings to a move.
#[derive(Serialize, Deserialize, Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Terms {
    /// Where this end's driver asked the route to go, if it asked.
    pub(crate) to: Option<Leg>,
    /// Where this end's route is.
    pub(crate) on: Leg,
}

/// The move both ends agreed: the stage that opens the new route, the families a direct one
/// punches, and the relays a TURN one may use.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Agreed {
    pub(crate) stage: PathStage,
    pub(crate) families: Families,
    pub(crate) relays: Relays,
}

/// The TURN servers a stage may allocate on.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Relays {
    /// Every usable server, ranked as the node prefers.
    Any,
    /// Only those ranking as ours (`RelayClass::of_priority`): a route made again off a third
    /// party's relay never lands on one.
    Ours,
}

impl Relays {
    /// `config` keeping only the servers this allows.
    pub(crate) fn apply(self, mut config: TurnRelayConfig) -> TurnRelayConfig {
        if self == Relays::Ours {
            let ours =
                |s: &TurnServerCredential| RelayClass::of_priority(s.priority) == RelayClass::Ours;
            config.servers.retain(ours);
        }
        config
    }
}

/// The move both ends make, computed alike on each: `leads` is whether this end leads the pair
/// (`pair_role::leads`), so the two ends pass opposite values. The leader's ask goes first, but a
/// move onto IPv6 yields to any other; an end that holds IPv6 (it says `HoldsIpv6`, or asks for
/// IPv4) is never moved onto it, and a direct punch from a relay leaves IPv6 out for it.
pub(crate) fn agree(mine: Terms, theirs: Terms, leads: bool) -> Option<Agreed> {
    if mine.on != theirs.on || mine.on == Leg::ServerRelay {
        return None;
    }
    let holds = |leg: Option<Leg>| matches!(leg, Some(Leg::HoldsIpv6 | Leg::DirectIpv4));
    let relays = |to: Leg| match to {
        Leg::TurnOurs => Relays::Ours,
        _ => Relays::Any,
    };
    let held = holds(mine.to) || holds(theirs.to);
    let (first, second) = match leads {
        true => (mine.to, theirs.to),
        false => (theirs.to, mine.to),
    };
    // A move onto IPv6 is opportunistic: it gives way to any other ask, whoever leads, so an end
    // that holds IPv6 while asking something else is not moved onto it.
    let asks = [first, second].into_iter().flatten();
    let needed = asks
        .clone()
        .find(|leg| !matches!(leg, Leg::HoldsIpv6 | Leg::DirectIpv6));
    let to = needed.or_else(|| asks.clone().find(|leg| *leg == Leg::DirectIpv6 && !held))?;
    let (stage, families) = match (mine.on, to) {
        (Leg::Turn, Leg::Direct) => (PathStage::Direct, Families::Both.narrowed(held)),
        (Leg::Turn, Leg::DirectIpv6) => (PathStage::Direct, Families::Ipv6Only),
        (Leg::Direct, Leg::DirectIpv4) => (PathStage::Direct, Families::Ipv4Only),
        (Leg::Direct | Leg::PeerRelay, Leg::Turn) => (PathStage::Turn, Families::Both),
        // The PeerRelay stage takes the route both ends hold through the volunteer, and confirms
        // over it that each took it (`volunteer_route_take`): both attach it, or neither does.
        // From a volunteer's route it is asked only for another's that relays VPN
        // (`relay_remake`), and only between two ends at `VOLUNTEER_VPN_SINCE`.
        (Leg::Turn | Leg::PeerRelay, Leg::PeerRelay) => (PathStage::PeerRelay, Families::Both),
        // A direct route punched again over IPv6 alone, replacing the one on IPv4.
        (Leg::Direct, Leg::DirectIpv6) => (PathStage::Direct, Families::Ipv6Only),
        // A TURN route made again on our relays alone (`relay_remake`); from a volunteer's route
        // only between two ends at `VOLUNTEER_VPN_SINCE`.
        (Leg::Turn | Leg::PeerRelay, Leg::TurnOurs) => (PathStage::Turn, Families::Both),
        _ => return None,
    };
    Some(Agreed {
        stage,
        families,
        relays: relays(to),
    })
}
