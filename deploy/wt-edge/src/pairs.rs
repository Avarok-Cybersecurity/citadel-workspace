//! The datagram pairs, as pure state: which session holds each side of each pair, and when a
//! side's session must close. No I/O and no clock of their own: callers pass `now`. The pump
//! (`pair_pump`) is the I/O around them.
//!
//! A session is one side of one pair, so a datagram's destination is decided by the session it
//! arrived on, never by anything it carries: the edge reads no byte of it.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::pair_token::{Claim, Side};

/// Where a session sits: the pair id and its side.
pub type Seat = ([u8; 16], Side);

pub fn seat(claim: &Claim) -> Seat {
    (claim.pair, claim.side)
}

/// Every occupied seat, bounded. `V` is what the pump sends a partner's datagrams through.
pub struct Pairs<V> {
    max: usize,
    seats: HashMap<Seat, (u64, V)>,
}

/// The table holds `max` seats already, and this one is not among them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Full;

impl<V: Clone> Pairs<V> {
    pub fn new(max: usize) -> Self {
        Self {
            max,
            seats: HashMap::new(),
        }
    }

    /// Seats session `id` at `seat`. A session already there is displaced and returned (the
    /// newest wins: a reconnect, or a renewal with a fresh token for the same seat).
    pub fn attach(&mut self, seat: Seat, id: u64, via: V) -> Result<Option<(u64, V)>, Full> {
        if !self.seats.contains_key(&seat) && self.seats.len() >= self.max {
            return Err(Full);
        }
        Ok(self.seats.insert(seat, (id, via)))
    }

    /// Frees `seat` if session `id` still holds it; a displaced session's leaving frees nothing.
    pub fn detach(&mut self, seat: Seat, id: u64) {
        if self
            .seats
            .get(&seat)
            .is_some_and(|(holder, _)| *holder == id)
        {
            self.seats.remove(&seat);
        }
    }

    /// What the other side of `seat`'s pair is reached through, if anyone sits there.
    pub fn partner(&self, seat: Seat) -> Option<V> {
        let (pair, side) = seat;
        self.seats
            .get(&(pair, side.other()))
            .map(|(_, v)| v.clone())
    }

    pub fn len(&self) -> usize {
        self.seats.len()
    }

    pub fn is_empty(&self) -> bool {
        self.seats.is_empty()
    }
}

/// How long a side may last, each explicit (settings.rs).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PairLimits {
    /// A side with no partner, never had or gone, closes after this.
    pub wait: Duration,
    /// A side through which no datagram passed either way closes after this.
    pub idle: Duration,
    /// A side closes this long after it was seated, whatever it carries: a removed member stops
    /// being relayed by then. A fresh token for the same seat renews it in place.
    pub lifetime: Duration,
}

/// What a side's session has seen.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SideState {
    pub seated_at: Instant,
    /// Since when it has had no partner; `None` while it has one.
    pub alone_since: Option<Instant>,
    pub last_datagram: Instant,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Close {
    Alone,
    Idle,
    Lifetime,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// Look again in this long, at the latest.
    Continue(Duration),
    Close(Close),
}

/// Whether a side closes at `now`, and if not, when to look again.
pub fn verdict(state: &SideState, limits: &PairLimits, now: Instant) -> Verdict {
    let deadlines = [
        (state.seated_at + limits.lifetime, Close::Lifetime),
        (state.last_datagram + limits.idle, Close::Idle),
    ]
    .into_iter()
    .chain(
        state
            .alone_since
            .map(|since| (since + limits.wait, Close::Alone)),
    );
    let (at, why) = deadlines
        .min_by_key(|(at, _)| *at)
        .expect("lifetime and idle always apply");
    if now >= at {
        Verdict::Close(why)
    } else {
        Verdict::Continue(at - now)
    }
}

#[cfg(test)]
#[path = "pairs_tests.rs"]
mod tests;
