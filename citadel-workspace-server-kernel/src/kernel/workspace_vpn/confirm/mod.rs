//! Which members asked to be confirmed to which computers (docs/plans/vpn/07 §7.10), for as long
//! as this server runs: kept in memory, never stored, logged or shown. Pure: what each
//! connection says and when it ended is told to it, with the time, and it answers which
//! computers have something new to hear.
//!
//! An account may be signed in on several devices at once. What each connection asks for is its
//! own: one device turning its VPN off withdraws nothing another asked for.

mod lifetime;
mod limits;
mod record;
mod telling;

pub use limits::Over;
use limits::{Counted, Rate};
use record::{Asked, Link};
pub use telling::ToTell;

use citadel_io::time::Instant;
use citadel_sdk::prelude::device_cert::DeviceId;
use citadel_sdk::vpn::citadel_vpn::{AccountSays, MAX_CONFIRMED, MAX_ROOMS};
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// One connection of an account; a later one's is higher.
pub type LinkId = u64;

/// Whose connection it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Whose {
    pub cid: u64,
    pub user_id: String,
    pub device: DeviceId,
}

#[derive(Debug, Default)]
pub struct Confirmations {
    links: HashMap<LinkId, Link>,
    /// By computer, then by the account that asked.
    computers: HashMap<u64, BTreeMap<u64, Asked>>,
    rate: Rate,
    over: Counted,
}

impl Confirmations {
    pub fn opened(&mut self, link: LinkId, whose: Whose) {
        drop(self.links.insert(link, Link::of(whose)));
    }

    /// Connection `link` said `says`; `offers`: its exit is offered now. Returns the computers
    /// with something new to hear. What is over a limit is counted and otherwise let be: the
    /// account is answered as ever.
    pub fn heard(
        &mut self,
        link: LinkId,
        says: Option<&AccountSays>,
        offers: bool,
        now: Instant,
    ) -> BTreeSet<u64> {
        let Some(speaks) = self.links.get_mut(&link) else {
            return BTreeSet::new();
        };
        speaks.heard = says.map(|says| says.round);
        speaks.offered_in = says.filter(|_| offers).map(|says| {
            let rooms = says.offered_in.iter().take(MAX_ROOMS);
            rooms.cloned().collect()
        });
        let whose = speaks.whose.clone();
        self.take_over(link, &whose);
        let had = self.links[&link].asks.clone();
        let wanted: BTreeSet<u64> = says.map_or_else(BTreeSet::new, |says| {
            let named = &says.confirm_me_to;
            if named.len() > MAX_CONFIRMED {
                self.over.count(Over::Account);
            }
            named.iter().copied().take(MAX_CONFIRMED).collect()
        });
        let mut news: BTreeSet<u64> = had
            .difference(&wanted)
            .copied()
            .filter(|computer| self.withdraw(link, whose.cid, *computer, now))
            .collect();
        for computer in wanted.difference(&had) {
            match self.ask(link, &whose, *computer, now) {
                Ok(true) => drop(news.insert(*computer)),
                Ok(false) => {}
                Err(over) => self.over.count(over),
            }
        }
        news
    }

    /// What this device's earlier connections asked for is `link`'s: its agent is back, whether or
    /// not the end of the earlier one was noticed yet.
    fn take_over(&mut self, link: LinkId, whose: &Whose) {
        let before: Vec<LinkId> = self
            .links
            .iter()
            .filter(|(id, other)| **id < link && other.whose == *whose)
            .map(|(id, _)| *id)
            .collect();
        for old in before {
            let Some(old_link) = self.links.remove(&old) else {
                continue;
            };
            for computer in old_link.asks {
                if let Some(asked) = self.asked_mut(computer, whose.cid) {
                    let _ = asked.by.remove(&old);
                    let _ = asked.by.insert(link);
                }
                if let Some(speaks) = self.links.get_mut(&link) {
                    let _ = speaks.asks.insert(computer);
                }
            }
        }
    }

    fn asked_mut(&mut self, computer: u64, cid: u64) -> Option<&mut Asked> {
        self.computers.get_mut(&computer)?.get_mut(&cid)
    }

    /// `link` asks for `computer`. Whether the computer has something new to hear: not when
    /// another device of the account asked already.
    fn ask(
        &mut self,
        link: LinkId,
        whose: &Whose,
        computer: u64,
        now: Instant,
    ) -> Result<bool, Over> {
        let open = self
            .asked_mut(computer, whose.cid)
            .is_some_and(|asked| asked.withdrawn.is_none());
        if !open {
            if self.computers_of(whose.cid) >= MAX_CONFIRMED {
                return Err(Over::Account);
            }
            if !self.rate.takes(whose.cid, now) {
                return Err(Over::Rate);
            }
            self.make_room(computer, whose.cid)?;
        }
        let told = self.computers.entry(computer).or_default();
        let asked = told
            .entry(whose.cid)
            .or_insert_with(|| Asked::by(&whose.user_id));
        asked.withdrawn = None;
        asked.told_no = asked.told_no && open;
        let _ = asked.by.insert(link);
        if let Some(speaks) = self.links.get_mut(&link) {
            let _ = speaks.asks.insert(computer);
        }
        Ok(!open)
    }

    /// The computers account `cid` asks for now, over all its connections.
    fn computers_of(&self, cid: u64) -> usize {
        let of = self.links.values().filter(|link| link.whose.cid == cid);
        let all: BTreeSet<&u64> = of.flat_map(|link| &link.asks).collect();
        all.len()
    }

    /// Room for `cid` at `computer`: a full one lets go of an account it was told no about, so
    /// accounts without the permission keep nobody out.
    fn make_room(&mut self, computer: u64, cid: u64) -> Result<(), Over> {
        let Some(told) = self.computers.get_mut(&computer) else {
            return Ok(());
        };
        if told.len() < MAX_CONFIRMED || told.contains_key(&cid) {
            return Ok(());
        }
        let no = told.iter().find(|(_, asked)| asked.told_no);
        let (no, by) = no
            .map(|(cid, asked)| (*cid, asked.by.clone()))
            .ok_or(Over::Computer)?;
        drop(told.remove(&no));
        for link in by {
            if let Some(link) = self.links.get_mut(&link) {
                let _ = link.asks.remove(&computer);
            }
        }
        Ok(())
    }

    /// `link` asks for `computer` no more. Whether no other connection of the account does.
    fn withdraw(&mut self, link: LinkId, cid: u64, computer: u64, now: Instant) -> bool {
        if let Some(speaks) = self.links.get_mut(&link) {
            let _ = speaks.asks.remove(&computer);
        }
        let Some(asked) = self.asked_mut(computer, cid) else {
            return false;
        };
        let _ = asked.by.remove(&link);
        if !asked.by.is_empty() || asked.withdrawn.is_some() {
            return false;
        }
        asked.withdrawn = Some(now);
        asked.told_no = false;
        true
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_limits;
