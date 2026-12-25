//! Which kind of path a connection prefers, per traffic class (owner decision, 2026-12-16).
//!
//! Reliable, ordered traffic (messaging, control, files) wants the shortest path that holds:
//! direct first. Unreliable, unordered traffic (calls, datagrams) follows the owner's rule of
//! 2026-12-18: direct, then our VPS relays, then Cloudflare's, and the workspace server only as
//! the last resort ([`PathRanking::last_resort`]). The order is only where measurement starts:
//! measured quality overrides it beyond [`PathSwitchConfig`](super::PathSwitchConfig)'s margins
//! (`path_rank`), except that nothing measured lifts a last resort over another path.
//!
//! This is the node's own preference among the paths the server's
//! [`PathPolicy`](super::PathPolicy) allows. It names the same paths as [`PathKind`], with TURN
//! split by whose relay it is ([`RankedPath::kind`]); its traffic classes are the policy's
//! [`PathClass`]es grouped by what they need ([`TrafficClass::of`]).

use std::fmt;

use super::{PathClass, PathKind};

/// A kind of path between two peers.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RankedPath {
    /// Peer to peer, hole-punched or on a LAN.
    Direct,
    /// Through another peer that volunteers to relay.
    Volunteer,
    /// Through one of our own TURN relays (deploy/turn/inventory.json).
    OwnedRelay,
    /// Through Cloudflare's TURN.
    CloudflareTurn,
    /// Through the workspace server.
    ServerRelay,
}

impl RankedPath {
    /// The [`PathKind`] this path is.
    pub const fn kind(self) -> PathKind {
        match self {
            RankedPath::Direct => PathKind::Direct,
            RankedPath::Volunteer => PathKind::PeerRelay,
            RankedPath::OwnedRelay | RankedPath::CloudflareTurn => PathKind::Turn,
            RankedPath::ServerRelay => PathKind::ServerRelay,
        }
    }

    /// The class of a TURN route on a relay of `priority` (the `IceServer` entry's): ours rank
    /// below [`Self::THIRD_PARTY_RELAY_PRIORITY`] (deploy/turn/inventory.json gives them 0), and
    /// anything else, or a relay whose priority this end never learnt (the peer allocated), is
    /// counted as third-party.
    pub const fn of_turn_relay(priority: Option<u8>) -> Self {
        match priority {
            Some(p) if p < Self::THIRD_PARTY_RELAY_PRIORITY => RankedPath::OwnedRelay,
            _ => RankedPath::CloudflareTurn,
        }
    }

    /// The priority the tenant gives Cloudflare's TURN (`CLOUDFLARE_IDENTITY` in
    /// deploy/tenant-worker/control/turn/cloudflare.mjs).
    pub const THIRD_PARTY_RELAY_PRIORITY: u8 = 10;

    /// Every class, once.
    pub const ALL: [RankedPath; 5] = [
        RankedPath::Direct,
        RankedPath::Volunteer,
        RankedPath::OwnedRelay,
        RankedPath::CloudflareTurn,
        RankedPath::ServerRelay,
    ];
}

/// What the traffic needs from its path.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TrafficClass {
    /// Reliable and ordered: messaging, control, files.
    Reliable,
    /// Unreliable and unordered: streaming media, datagrams.
    Unreliable,
}

impl TrafficClass {
    /// What a policy [`PathClass`] needs: everything but media and VPN packets must arrive, in order.
    pub const fn of(class: PathClass) -> Self {
        match class {
            PathClass::Control | PathClass::Msg | PathClass::File => TrafficClass::Reliable,
            PathClass::Media | PathClass::Vpn => TrafficClass::Unreliable,
        }
    }
}

/// A ranking that names a class twice, or leaves one out.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PathRankingError {
    Duplicate(TrafficClass, RankedPath),
    Missing(TrafficClass, RankedPath),
}

impl fmt::Display for PathRankingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Duplicate(t, p) => write!(f, "the {t:?} path ranking names {p:?} more than once"),
            Self::Missing(t, p) => write!(f, "the {t:?} path ranking leaves out {p:?}"),
        }
    }
}

impl std::error::Error for PathRankingError {}

/// The static preference order of every [`RankedPath`], for each [`TrafficClass`]. Only
/// [`Self::new`] builds one other than the default, and it accepts each class exactly once.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PathRanking {
    reliable: [RankedPath; 5],
    unreliable: [RankedPath; 5],
}

impl PathRanking {
    /// The owner's order (2026-12-16).
    pub const OWNER_DEFAULT: Self = Self {
        reliable: [
            RankedPath::Direct,
            RankedPath::Volunteer,
            RankedPath::OwnedRelay,
            RankedPath::CloudflareTurn,
            RankedPath::ServerRelay,
        ],
        unreliable: [
            RankedPath::Direct,
            RankedPath::OwnedRelay,
            RankedPath::CloudflareTurn,
            RankedPath::Volunteer,
            RankedPath::ServerRelay,
        ],
    };

    /// A ranking from most to least preferred, for each traffic class. Fails on a class named
    /// twice or left out: there is no default slot to fall into.
    pub fn new(
        reliable: &[RankedPath],
        unreliable: &[RankedPath],
    ) -> Result<Self, PathRankingError> {
        Ok(Self {
            reliable: Self::validated(TrafficClass::Reliable, reliable)?,
            unreliable: Self::validated(TrafficClass::Unreliable, unreliable)?,
        })
    }

    fn validated(
        traffic: TrafficClass,
        order: &[RankedPath],
    ) -> Result<[RankedPath; 5], PathRankingError> {
        for (i, class) in order.iter().enumerate() {
            if order[..i].contains(class) {
                return Err(PathRankingError::Duplicate(traffic, *class));
            }
        }
        if let Some(missing) = RankedPath::ALL.iter().find(|c| !order.contains(c)) {
            return Err(PathRankingError::Missing(traffic, *missing));
        }
        // Every one of the five, none twice: exactly five.
        Ok(order.try_into().expect("five distinct classes"))
    }

    /// The order for `traffic`, most preferred first.
    pub fn order(&self, traffic: TrafficClass) -> &[RankedPath; 5] {
        match traffic {
            TrafficClass::Reliable => &self.reliable,
            TrafficClass::Unreliable => &self.unreliable,
        }
    }

    /// Where `class` stands for `traffic`: 0 is most preferred.
    pub fn position(&self, class: RankedPath, traffic: TrafficClass) -> usize {
        self.order(traffic)
            .iter()
            .position(|c| *c == class)
            .expect("a validated ranking holds every class")
    }

    /// The path `traffic` takes only when no other works: media's last-ranked (the workspace
    /// server, by default), which a faster round trip never lifts over a relay. Messaging has
    /// none: its order is only where measurement starts.
    pub fn last_resort(&self, traffic: TrafficClass) -> Option<RankedPath> {
        match traffic {
            TrafficClass::Reliable => None,
            TrafficClass::Unreliable => Some(self.unreliable[4]),
        }
    }

    /// Whether a TURN allocation should race our relays ahead of Cloudflare's. One allocation
    /// serves both traffic classes, so it does when EITHER class ranks [`RankedPath::OwnedRelay`]
    /// above [`RankedPath::CloudflareTurn`]; the allocation's own margin still lets a measurably
    /// faster Cloudflare win. This is the only source of that choice.
    pub fn prefers_owned_relay(&self) -> bool {
        [TrafficClass::Reliable, TrafficClass::Unreliable]
            .iter()
            .any(|t| {
                self.position(RankedPath::OwnedRelay, *t)
                    < self.position(RankedPath::CloudflareTurn, *t)
            })
    }
}

impl Default for PathRanking {
    /// [`Self::OWNER_DEFAULT`].
    fn default() -> Self {
        Self::OWNER_DEFAULT
    }
}

#[cfg(test)]
#[path = "path_ranking_tests.rs"]
mod tests;
