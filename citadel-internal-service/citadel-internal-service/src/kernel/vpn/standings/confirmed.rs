//! What a computer that offers its exit knows of whom it may serve (docs/plans/vpn/07 §7.10): the
//! workspace server's last word on each account that asked to be confirmed to it, and whom the
//! exit is offered to. A word is dated by when the answer that gave it was asked for, so it is
//! never held longer than [`WORD_GOOD_FOR`] after the server gave it, however often the link to
//! the server drops and comes back. Pure: the time is passed in.

use citadel_sdk::vpn::citadel_vpn::{ServerSays, Standing, Word, WORD_GOOD_FOR};
use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, SystemTime};
use tokio::time::Instant;

/// How long an account that arrives waits for the server's word on it before it is refused.
pub(super) const FIRST_WORD_WAITS: Duration = Duration::from_secs(5);

/// A moment, by the clock that runs while the computer is awake and the one that people set.
#[derive(Clone, Copy, Debug)]
pub(super) struct At {
    pub(super) awake: Instant,
    pub(super) wall: SystemTime,
}

impl At {
    pub(super) fn now() -> Self {
        Self {
            awake: Instant::now(),
            wall: SystemTime::now(),
        }
    }

    /// How long ago `earlier` was, by whichever clock says longer: the one stops while the
    /// computer sleeps, the other may be set back.
    fn since(self, earlier: Self) -> Duration {
        let awake = self.awake.saturating_duration_since(earlier.awake);
        let wall = self.wall.duration_since(earlier.wall);
        awake.max(wall.unwrap_or(Duration::ZERO))
    }
}

/// Whom an exit is offered to, but for its rooms and offices: those the workspace server is told,
/// and its word says whether an account is in one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum OfferedTo {
    /// Everybody in the workspace.
    Workspace,
    /// These accounts, and the people in the rooms and offices it is offered to.
    Chosen(BTreeSet<u64>),
}

impl Default for OfferedTo {
    /// Nobody.
    fn default() -> Self {
        Self::Chosen(BTreeSet::new())
    }
}

#[derive(Debug, Default)]
pub(super) struct Confirmed {
    offered: OfferedTo,
    round: u64,
    /// When each round the server may still answer was asked.
    asked: BTreeMap<u64, At>,
    words: BTreeMap<u64, (Word, At)>,
    /// The accounts whose connection has arrived, or that ask to connect, and since when.
    arrived: BTreeMap<u64, At>,
}

impl Confirmed {
    pub(super) fn offer_to(&mut self, offered: OfferedTo) {
        self.offered = offered;
    }

    /// The server is asked for its words anew: the round to name to it.
    pub(super) fn asking(&mut self, now: At) -> u64 {
        self.asked.retain(|_, at| now.since(*at) < WORD_GOOD_FOR);
        self.round += 1;
        let _ = self.asked.insert(self.round, now);
        self.round
    }

    /// The server's answer. A yes to a round this computer cannot date is not taken. An account
    /// it says nothing of keeps its last word, and that word's date.
    pub(super) fn heard(&mut self, says: &ServerSays, now: At) {
        let asked = self.asked.get(&says.heard).copied();
        for (cid, word) in &says.confirmed {
            let at = match (word, asked) {
                (Word::Yes { .. }, None) => continue,
                (Word::No | Word::Withdrawn, None) => now,
                (_, Some(at)) => at,
            };
            let _ = self.words.insert(*cid, (*word, at));
        }
        let named = &says.confirmed;
        self.words
            .retain(|cid, (_, at)| named.contains_key(cid) || now.since(*at) < WORD_GOOD_FOR);
    }

    /// `cid`'s connection arrived, or it asks for one.
    pub(super) fn arrived(&mut self, cid: u64, now: At) {
        let _ = self.arrived.entry(cid).or_insert(now);
    }

    /// `cid`'s connection ended.
    pub(super) fn left(&mut self, cid: u64) {
        let _ = self.arrived.remove(&cid);
    }

    /// How `cid` stands with the exit; `None` while the server's word on it may still come.
    pub(super) fn standing(&self, cid: u64, now: At) -> Option<Standing> {
        match self.words.get(&cid) {
            Some((Word::No, _)) => Some(Standing::NotForYou),
            Some((Word::Yes { in_rooms }, at)) if now.since(*at) < WORD_GOOD_FOR => {
                let offered = match &self.offered {
                    OfferedTo::Workspace => true,
                    OfferedTo::Chosen(people) => *in_rooms || people.contains(&cid),
                };
                Some(match offered {
                    true => Standing::Served,
                    false => Standing::NotForYou,
                })
            }
            Some((Word::Yes { .. }, _)) => Some(Standing::CouldNotCheck),
            // It may ask again at this moment, as one the server never named may.
            Some((Word::Withdrawn, _)) | None => match self.arrived.get(&cid) {
                Some(at) if now.since(*at) < FIRST_WORD_WAITS => None,
                _ => Some(Standing::CouldNotCheck),
            },
        }
    }

    /// The accounts that hear the offer: those that may use the exit, and each chosen one the
    /// server has not said no to, which asks to be confirmed only once it knows of the offer.
    pub(super) fn told(&self, now: At) -> BTreeSet<u64> {
        let served = |cid: &u64| self.standing(*cid, now) == Some(Standing::Served);
        let mut told: BTreeSet<u64> = self.words.keys().copied().filter(served).collect();
        if let OfferedTo::Chosen(people) = &self.offered {
            let refused = |cid: &u64| matches!(self.words.get(cid), Some((Word::No, _)));
            told.extend(people.iter().copied().filter(|cid| !refused(cid)));
        }
        told
    }

    /// How long until the next yes runs out.
    pub(super) fn next_to_run_out(&self, now: At) -> Option<Duration> {
        let yes = self.words.values().filter_map(|(word, at)| match word {
            Word::Yes { .. } => WORD_GOOD_FOR.checked_sub(now.since(*at)),
            Word::No | Word::Withdrawn => None,
        });
        yes.filter(|left| !left.is_zero()).min()
    }
}

#[cfg(test)]
#[path = "confirmed_tests.rs"]
mod tests;
