//! `count` (docs/plans/vpn/02-pipelines.md §2.3), here so the relays' VPN limits (`gate`) and the
//! exit (`citadel_vpn`) count alike: bytes per member and in total, against a pair of
//! limits that may each be unlimited. Over a limit: drop, never queue. The clock is passed in.

use std::collections::HashMap;
use std::time::Duration;

use crate::proto::volunteer::{Bound, ResourceLimit, TokenBucket};

/// What became of one packet.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Counted {
    Pass,
    OverMember,
    OverTotal,
}

#[derive(Debug)]
pub struct Meter {
    limit: ResourceLimit<Bound<u32>>,
    total: Option<TokenBucket>,
    members: HashMap<u64, (Option<TokenBucket>, u64)>,
    bytes: u64,
}

fn bucket(bound: Bound<u32>, now: Duration) -> Option<TokenBucket> {
    match bound {
        Bound::Unlimited => None,
        Bound::AtMost(kbps) => Some(TokenBucket::new(kbps, now)),
    }
}

impl Meter {
    /// Kilobits a second, in all and per member.
    pub fn new(limit: ResourceLimit<Bound<u32>>, now: Duration) -> Self {
        Self {
            limit,
            total: bucket(limit.total, now),
            members: HashMap::new(),
            bytes: 0,
        }
    }

    /// Counts `len` bytes of `member`'s at `now`. A member's bytes are counted only when they pass.
    pub fn count(&mut self, member: u64, len: usize, now: Duration) -> Counted {
        let per_member = self.limit.per_peer;
        let (mine, _) = self
            .members
            .entry(member)
            .or_insert_with(|| (bucket(per_member, now), 0));
        if mine.as_mut().is_some_and(|b| b.available(now) < len as u64) {
            return Counted::OverMember;
        }
        if let Some(total) = &mut self.total {
            if !total.take(len, now) {
                return Counted::OverTotal;
            }
        }
        let (mine, bytes) = self.members.get_mut(&member).expect("inserted above");
        if let Some(b) = mine {
            b.take(len, now);
        }
        *bytes += len as u64;
        self.bytes += len as u64;
        Counted::Pass
    }

    /// Bytes counted for `member`: the only record an exit keeps by default (07 §7.7).
    pub fn member_bytes(&self, member: u64) -> u64 {
        self.members.get(&member).map_or(0, |(_, b)| *b)
    }

    pub fn total_bytes(&self) -> u64 {
        self.bytes
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T: Duration = Duration::from_secs(10);

    fn meter(total: Bound<u32>, per_peer: Bound<u32>) -> Meter {
        Meter::new(ResourceLimit { total, per_peer }, T)
    }

    #[test]
    fn unlimited_passes_everything_and_counts_it() {
        let mut m = meter(Bound::Unlimited, Bound::Unlimited);
        for _ in 0..10_000 {
            assert_eq!(m.count(1, 1500, T), Counted::Pass);
        }
        assert_eq!(m.member_bytes(1), 15_000_000);
        assert_eq!(m.total_bytes(), 15_000_000);
    }

    #[test]
    fn a_member_over_its_share_is_dropped_without_spending_the_total() {
        // 8 kbit/s = 1000 bytes a second.
        let mut m = meter(Bound::AtMost(16), Bound::AtMost(8));
        assert_eq!(m.count(1, 1000, T), Counted::Pass);
        assert_eq!(m.count(1, 1, T), Counted::OverMember);
        assert_eq!(m.count(2, 1000, T), Counted::Pass);
        assert_eq!(m.count(3, 1, T), Counted::OverTotal);
        assert_eq!(m.member_bytes(1), 1000);
        // A second later both refill.
        assert_eq!(m.count(1, 1000, T + Duration::from_secs(1)), Counted::Pass);
    }
}
