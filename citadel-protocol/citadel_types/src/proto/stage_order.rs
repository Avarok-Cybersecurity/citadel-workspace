//! Which path a P2P attempt tries first, for each traffic class, as both ends of a pair agree it
//! (topology P3b). Pure.
//!
//! Each end asks for an order per class from its own [`PathRanking`]: a class whose best-ranked
//! TURN path stands above [`RankedPath::Direct`] asks for [`StageOrder::RelayFirst`], and any
//! other asks for [`StageOrder::DirectFirst`] (both classes, by the owner's ranking of 2026-12-18,
//! which puts direct first for media too). The pair runs a class relay-first only when BOTH ends
//! ask for it, so an end that may not use relays first (a free tier) keeps the order it asked for,
//! and both ends compute the same answer from the same two requests.
//!
//! The requests travel inside each end's signed key-exchange stage (`peer::kex_order` in
//! `citadel_proto`), so the server relaying them can neither strip nor alter them.

use super::{PathRanking, RankedPath, TrafficClass};

/// Which of a plan's P2P stages an attempt runs first.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum StageOrder {
    /// The hole punch first, then TURN.
    DirectFirst,
    /// TURN first, then the hole punch.
    RelayFirst,
}

/// The order of each traffic class, as one end asks for it or as the pair agreed it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct StageOrders {
    pub reliable: StageOrder,
    pub unreliable: StageOrder,
}

/// The encoding's version; a decoder refuses any other.
const ENCODING: u8 = 1;

impl StageOrders {
    /// What an end with `ranking` asks for.
    pub fn requested_by(ranking: &PathRanking) -> Self {
        let of = |traffic| {
            let best_relay = ranking
                .position(RankedPath::OwnedRelay, traffic)
                .min(ranking.position(RankedPath::CloudflareTurn, traffic));
            match best_relay < ranking.position(RankedPath::Direct, traffic) {
                true => StageOrder::RelayFirst,
                false => StageOrder::DirectFirst,
            }
        };
        Self {
            reliable: of(TrafficClass::Reliable),
            unreliable: of(TrafficClass::Unreliable),
        }
    }

    /// What a pair runs: a class relay-first only when both ends asked for it. Symmetric, so
    /// each end computes the same answer.
    pub fn agree(mine: Self, theirs: Self) -> Self {
        let both = |a: StageOrder, b: StageOrder| match (a, b) {
            (StageOrder::RelayFirst, StageOrder::RelayFirst) => StageOrder::RelayFirst,
            _ => StageOrder::DirectFirst,
        };
        Self {
            reliable: both(mine.reliable, theirs.reliable),
            unreliable: both(mine.unreliable, theirs.unreliable),
        }
    }

    /// The order of `traffic`.
    pub fn of(&self, traffic: TrafficClass) -> StageOrder {
        match traffic {
            TrafficClass::Reliable => self.reliable,
            TrafficClass::Unreliable => self.unreliable,
        }
    }

    /// Two bytes: the encoding's version, then one bit per class (set: relay-first).
    pub fn encode(self) -> [u8; 2] {
        let bit = |order, at: u8| match order {
            StageOrder::RelayFirst => 1u8 << at,
            StageOrder::DirectFirst => 0,
        };
        [ENCODING, bit(self.reliable, 0) | bit(self.unreliable, 1)]
    }

    /// [`Self::encode`]'s inverse; `None` for another encoding or an unknown bit.
    pub fn decode(bytes: [u8; 2]) -> Option<Self> {
        let [version, bits] = bytes;
        if version != ENCODING || bits & !0b11 != 0 {
            return None;
        }
        let order = |at: u8| match bits & (1 << at) {
            0 => StageOrder::DirectFirst,
            _ => StageOrder::RelayFirst,
        };
        Some(Self {
            reliable: order(0),
            unreliable: order(1),
        })
    }
}

#[cfg(test)]
#[path = "stage_order_tests.rs"]
mod tests;
