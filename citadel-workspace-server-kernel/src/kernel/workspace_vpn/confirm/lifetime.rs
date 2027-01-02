//! When what a connection asked for ends: with its account, or a while after it dropped.

use super::record::Link;
use super::{Confirmations, LinkId};
use citadel_io::time::Instant;
use citadel_sdk::vpn::citadel_vpn::WORD_GOOD_FOR;
use std::collections::BTreeSet;

impl Confirmations {
    /// Connection `link` ended. What it asked for is kept [`WORD_GOOD_FOR`], for an agent that
    /// comes back. Whether anything is kept, and so [`Self::lapse`] is to be called then.
    pub fn ended(&mut self, link: LinkId, now: Instant) -> bool {
        let Some(over) = self.links.get_mut(&link) else {
            return false;
        };
        over.offered_in = None;
        over.ended = Some(now);
        if over.asks.is_empty() {
            drop(self.links.remove(&link));
            return false;
        }
        true
    }

    /// What was kept long enough goes. Returns the computers with something new to hear.
    pub fn lapse(&mut self, now: Instant) -> BTreeSet<u64> {
        let long = |since: Instant| now.duration_since(since) >= WORD_GOOD_FOR;
        for told in self.computers.values_mut() {
            told.retain(|_, asked| !asked.withdrawn.is_some_and(long));
        }
        self.computers.retain(|_, told| !told.is_empty());
        self.rate.forget_old(now);
        self.end_where(|link| link.ended.is_some_and(long), now)
    }

    /// The account behind these connections is gone, or signed the devices out for good.
    pub fn end_where(&mut self, gone: impl Fn(&Link) -> bool, now: Instant) -> BTreeSet<u64> {
        let ended: Vec<(LinkId, Link)> = self
            .links
            .iter()
            .filter(|(_, link)| gone(link))
            .map(|(id, link)| (*id, link.clone()))
            .collect();
        let mut news = BTreeSet::new();
        for (id, link) in ended {
            let withdrawn = link.asks.iter().copied();
            news.extend(
                withdrawn.filter(|computer| self.withdraw(id, link.whose.cid, *computer, now)),
            );
            drop(self.links.remove(&id));
        }
        news
    }
}
