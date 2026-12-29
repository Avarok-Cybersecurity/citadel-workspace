//! What each computer is told, and what it was told last.

use super::record::{Asked, Link};
use super::{Confirmations, LinkId};
use citadel_io::time::Instant;
use citadel_sdk::vpn::citadel_vpn::Word;
use std::collections::{BTreeMap, BTreeSet};

/// What a computer is told of, before each account's permission is read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToTell {
    /// The account the computer is signed in to.
    pub computer: String,
    pub heard: u64,
    /// The rooms and offices its exit is offered to.
    pub offered_in: Vec<String>,
    /// Each account that asked, by CID, with its user id; `None` once it asks no more.
    pub asked: BTreeMap<u64, Option<String>>,
}

impl Confirmations {
    /// The live connections of `computer`'s account whose exit is offered.
    pub fn offering(&self, computer: u64) -> Vec<LinkId> {
        let offers = |link: &Link| link.whose.cid == computer && link.offered_in.is_some();
        let all = self.links.iter().filter(|(_, link)| offers(link));
        all.map(|(id, _)| *id).collect()
    }

    /// Every computer that hears of accounts: one an account asked for, or offered in rooms.
    pub fn computers(&self) -> BTreeSet<u64> {
        let in_rooms = |link: &&Link| link.offered_in.as_ref().is_some_and(|in_| !in_.is_empty());
        let offered = self.links.values().filter(in_rooms);
        let asked = self.computers.keys().copied();
        asked.chain(offered.map(|link| link.whose.cid)).collect()
    }

    /// What connection `link` is to be told; `None` for one that said nothing.
    pub fn to_tell(&self, link: LinkId) -> Option<ToTell> {
        let link = self.links.get(&link)?;
        let told = match link.offered_in {
            Some(_) => self.computers.get(&link.whose.cid),
            None => None,
        };
        let user = |asked: &Asked| asked.withdrawn.is_none().then(|| asked.user_id.clone());
        Some(ToTell {
            computer: link.whose.user_id.clone(),
            heard: link.heard?,
            offered_in: link.offered_in.clone().unwrap_or_default(),
            asked: told
                .into_iter()
                .flatten()
                .map(|(cid, asked)| (*cid, user(asked)))
                .collect(),
        })
    }

    /// `words` went to connection `link`.
    pub fn told(&mut self, link: LinkId, words: &BTreeMap<u64, Word>) {
        let Some(computer) = self.links.get(&link).map(|link| link.whose.cid) else {
            return;
        };
        for (cid, word) in words {
            if let Some(asked) = self.asked_mut(computer, *cid) {
                asked.told_no = match word {
                    Word::Yes { .. } => false,
                    Word::No => asked.withdrawn.is_none(),
                    Word::Withdrawn => asked.withdrawn.is_some(),
                };
            }
        }
    }

    /// How often each limit was met, once it is worth saying again.
    pub fn over_to_say(&mut self, now: Instant) -> Option<String> {
        self.over.due(now)
    }
}
