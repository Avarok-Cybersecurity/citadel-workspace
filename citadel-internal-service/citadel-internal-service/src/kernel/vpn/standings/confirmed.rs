//! What a computer that offers its exit knows of whom it may serve (docs/plans/vpn/07 §7.10): the
//! workspace server's last word on each account that asked to be confirmed to it, and whom the
//! exit is offered to. A word is dated by when the answer that gave it was asked for, so it is
//! never held longer than [`WORD_GOOD_FOR`] after the server gave it, however often the link to
//! the server drops and comes back. Pure: the time is passed in.

use citadel_sdk::vpn::citadel_vpn::{ServerSays, Standing, Word, WORD_GOOD_FOR};
use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, SystemTime};
use tokio::time::Instant;

/// How long the server's word on an account may be on its way: one that arrives waits for it, and
/// one that withdrew its ask is served, for that long.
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

/// The server's word on one account.
#[derive(Clone, Copy, Debug)]
struct Said {
    word: Word,
    /// The round it answers, and when that was asked.
    round: u64,
    at: At,
    /// Since when the account asks no more, after a yes: it may be asking again.
    withdrawn: Option<At>,
}

impl Said {
    /// How long this yes counts still; `None` for one that is over, and for every other word.
    fn yes_for(&self, now: At) -> Option<Duration> {
        let Word::Yes { .. } = self.word else {
            return None;
        };
        let good = WORD_GOOD_FOR.checked_sub(now.since(self.at))?;
        let left = match self.withdrawn {
            Some(at) => good.min(FIRST_WORD_WAITS.checked_sub(now.since(at))?),
            None => good,
        };
        (!left.is_zero()).then_some(left)
    }
}

#[derive(Debug, Default)]
pub(super) struct Confirmed {
    offered: OfferedTo,
    /// The rooms and offices it is offered to besides.
    rooms: BTreeSet<String>,
    /// The last round asked before `rooms` changed, and before one was taken off.
    rooms_changed: u64,
    room_taken_off: u64,
    round: u64,
    /// When each round the server may still answer was asked.
    asked: BTreeMap<u64, At>,
    words: BTreeMap<u64, Said>,
    /// The people of `rooms`, by the server's last answer about these rooms.
    entitled: BTreeSet<u64>,
    /// The accounts whose connection has arrived, or that ask to connect, and since when.
    arrived: BTreeMap<u64, At>,
}

impl Confirmed {
    /// The exit is offered to `offered` and in `rooms`, which the server was told already: the
    /// next round asked is answered by them.
    pub(super) fn offer_to(&mut self, offered: OfferedTo, rooms: BTreeSet<String>) {
        if rooms != self.rooms {
            self.rooms_changed = self.round;
        }
        if !self.rooms.is_subset(&rooms) {
            self.room_taken_off = self.round;
        }
        self.rooms = rooms;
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
            let known = self.words.get_mut(cid);
            match known.filter(|_| *word == Word::Withdrawn) {
                Some(said) if matches!(said.word, Word::Yes { .. }) => {
                    let _ = said.withdrawn.get_or_insert(now);
                }
                _ => {
                    let withdrawn = None;
                    let word = *word;
                    let _ = self.words.insert(
                        *cid,
                        Said {
                            word,
                            round: says.heard,
                            at,
                            withdrawn,
                        },
                    );
                }
            }
        }
        if says.heard > self.rooms_changed {
            self.entitled = says.entitled.clone();
        }
        let named = &says.confirmed;
        self.words
            .retain(|cid, said| named.contains_key(cid) || now.since(said.at) < WORD_GOOD_FOR);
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
        let said = self.words.get(&cid);
        match said.map(|said| (said.word, said)) {
            Some((Word::No, _)) => Some(Standing::NotForYou),
            Some((Word::Yes { in_rooms }, said)) if said.yes_for(now).is_some() => {
                let named = match &self.offered {
                    OfferedTo::Workspace => true,
                    OfferedTo::Chosen(people) => people.contains(&cid),
                };
                Some(match named {
                    true => Standing::Served,
                    false => self.by_room(in_rooms, said.round),
                })
            }
            Some((Word::Yes { .. }, said)) if said.withdrawn.is_none() => {
                Some(Standing::CouldNotCheck)
            }
            // It may ask again at this moment, as one the server never named may.
            Some((Word::Yes { .. } | Word::Withdrawn, _)) | None => match self.arrived.get(&cid) {
                Some(at) if now.since(*at) < FIRST_WORD_WAITS => None,
                _ => Some(Standing::CouldNotCheck),
            },
        }
    }

    /// How an account that is offered the exit by a room alone stands: `in_rooms` is the server's
    /// answer to `round`, which says nothing of rooms that changed after it was asked. Only the
    /// server knows which room it meant.
    fn by_room(&self, in_rooms: bool, round: u64) -> Standing {
        if self.rooms.is_empty() {
            return Standing::NotForYou;
        }
        let since = match in_rooms {
            true => self.room_taken_off,
            false => self.rooms_changed,
        };
        match (round > since, in_rooms) {
            (false, _) => Standing::CouldNotCheck,
            (true, true) => Standing::Served,
            (true, false) => Standing::NotForYou,
        }
    }

    /// The accounts that hear the offer: each it is offered to that the server has not said no
    /// to. One asks to be confirmed only once it knows of the offer, and one whose yes ran out is
    /// not served, but may be again.
    pub(super) fn told(&self) -> BTreeSet<u64> {
        let in_a_room = |cid: &u64, word: Option<Word>| {
            let said_so = word == Some(Word::Yes { in_rooms: true });
            !self.rooms.is_empty() && (said_so || self.entitled.contains(cid))
        };
        let offered = |cid: &u64| match (&self.offered, self.words.get(cid).map(|said| said.word)) {
            (_, Some(Word::No)) => false,
            (OfferedTo::Workspace, word) => matches!(word, Some(Word::Yes { .. })),
            (OfferedTo::Chosen(people), word) => people.contains(cid) || in_a_room(cid, word),
        };
        let named = match &self.offered {
            OfferedTo::Workspace => None,
            OfferedTo::Chosen(people) => Some(people.iter()),
        };
        let known = self.words.keys().chain(named.into_iter().flatten());
        known
            .chain(&self.entitled)
            .copied()
            .filter(offered)
            .collect()
    }

    /// How long until the next yes runs out.
    pub(super) fn next_to_run_out(&self, now: At) -> Option<Duration> {
        self.words
            .values()
            .filter_map(|said| said.yes_for(now))
            .min()
    }
}

#[cfg(test)]
#[path = "confirmed_tests.rs"]
mod tests;
