//! What the two ends of a pair tell each other before a move, and the one move both compute.

use citadel_link::PathStage;
use serde::{Deserialize, Serialize};

use crate::proto::peer::p2p_path::P2pPath;

/// A path as the two ends name it to each other.
#[derive(Serialize, Deserialize, Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Leg {
    Direct,
    Turn,
    ServerRelay,
    /// Only ever named between two ends at `PEER_RELAY_SINCE`: no other end is on it or asks
    /// for it, so an older peer never reads this variant.
    PeerRelay,
    /// Not a place to go: a spare beside the route (`spare`). Only ever named between two ends
    /// that renew a dead TURN route.
    Spare,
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
}

/// What each end brings to a move.
#[derive(Serialize, Deserialize, Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Terms {
    /// Where this end's driver asked the route to go, if it asked.
    pub(crate) to: Option<Leg>,
    /// Where this end's route is.
    pub(crate) on: Leg,
}

/// Whether this end's `dead` route is one its peer has already left: no move can start from it,
/// and nothing the peer sends will ever end it here.
pub(crate) fn left_behind(mine: Terms, theirs: Terms, dead: bool) -> bool {
    dead && mine.on != theirs.on
}

/// Whether a move left the pair without a route: the ends stood on different ones, which neither
/// carries the other's traffic, and none was put in their place.
pub(crate) fn nothing_carries(mine: Terms, theirs: Terms, moved: bool, peer_moved: bool) -> bool {
    mine.on != theirs.on && !moved && !peer_moved
}

/// The move both ends make, computed alike on each: `leads` is whether this end leads the pair
/// (`pair_role::leads`), so the two ends pass opposite values. `renews` is whether both can
/// replace a TURN route by another.
pub(crate) fn agree(mine: Terms, theirs: Terms, leads: bool, renews: bool) -> Option<PathStage> {
    if renews && opens_next_relayed(mine, theirs) {
        return Some(PathStage::Turn);
    }
    if mine.on != theirs.on || mine.on == Leg::ServerRelay {
        return None;
    }
    let moves = |terms: Terms| terms.to.filter(|to| *to != Leg::Spare);
    let to = match leads {
        true => moves(mine).or(moves(theirs)),
        false => moves(theirs).or(moves(mine)),
    }?;
    match (mine.on, to) {
        (Leg::Turn, Leg::Direct) => Some(PathStage::Direct),
        (Leg::Direct | Leg::PeerRelay, Leg::Turn) => Some(PathStage::Turn),
        // The PeerRelay stage takes the route both ends hold through the volunteer, and confirms
        // over it that each took it (`volunteer_route_take`): both attach it, or neither does.
        (Leg::Turn, Leg::PeerRelay) => Some(PathStage::PeerRelay),
        _ => None,
    }
}

/// Whether an end asks for a new relayed route while one is on a relayed route already. Only a
/// dead route is left so, and its end's ask goes before any other. The two ends need not be on
/// one route: one may have gone over to its spare while the network of the other changed.
fn opens_next_relayed(mine: Terms, theirs: Terms) -> bool {
    let ends = [mine, theirs];
    ends.iter()
        .all(|end| matches!(end.on, Leg::Direct | Leg::Turn))
        && ends.iter().any(|end| end.on == Leg::Turn)
        && ends.iter().any(|end| end.to == Some(Leg::Turn))
}

/// The path a leg names, for a P2P leg.
pub(super) fn from_path(leg: Leg) -> Option<P2pPath> {
    match leg {
        Leg::Direct => Some(P2pPath::Direct),
        Leg::Turn => Some(P2pPath::Turn),
        Leg::PeerRelay => Some(P2pPath::PeerRelay),
        Leg::ServerRelay | Leg::Spare => None,
    }
}
