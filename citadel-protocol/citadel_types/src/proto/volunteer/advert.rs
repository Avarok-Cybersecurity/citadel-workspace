//! Volunteer adverts (VOLUNTEER-RELAY.md §2.2): the volunteer tells each direct peer, at most
//! once per [`ADVERT_INTERVAL`], whether it forwards and roughly how much room it has; a peer
//! keeps the newest advert of each volunteer and ignores stale or too-frequent ones.

use std::collections::HashMap;
use std::time::Duration;

use super::{AdvertScope, Headroom, RelayScope, VolunteerAdvert, VolunteerRelayConfig};

pub const ADVERT_INTERVAL: Duration = Duration::from_secs(30);

/// The headroom left with `open` of the config's tunnels in use.
pub fn headroom(cfg: &VolunteerRelayConfig, open: usize) -> Headroom {
    let max = cfg.limits().network.tunnels.total as usize;
    let free = max.saturating_sub(open);
    if free == 0 {
        Headroom::Low
    } else if free * 3 >= max * 2 {
        Headroom::High
    } else if free * 3 >= max {
        Headroom::Medium
    } else {
        Headroom::Low
    }
}

/// Paces the volunteer's own adverts, per peer.
#[derive(Clone, Debug, Default)]
pub struct AdvertPacer {
    seq: u64,
    last: HashMap<u64, Duration>,
}

impl AdvertPacer {
    /// The advert to send `peer` now, or `None` when one went out within [`ADVERT_INTERVAL`].
    pub fn next(
        &mut self,
        peer: u64,
        cfg: &VolunteerRelayConfig,
        open: usize,
        now: Duration,
    ) -> Option<VolunteerAdvert> {
        if self
            .last
            .get(&peer)
            .is_some_and(|t| now.saturating_sub(*t) < ADVERT_INTERVAL)
        {
            return None;
        }
        self.last.insert(peer, now);
        self.seq += 1;
        Some(VolunteerAdvert {
            seq: self.seq,
            volunteer: cfg.enabled(),
            scope: match cfg.scope() {
                RelayScope::SameWorkspace => AdvertScope::SameWorkspace,
                RelayScope::TrustedNode(_) => AdvertScope::TrustedNode,
            },
            headroom: headroom(cfg, open),
        })
    }

    /// Forgets a peer that is no longer direct.
    pub fn forget(&mut self, peer: u64) {
        self.last.remove(&peer);
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
struct Seen {
    advert: VolunteerAdvert,
    at: Duration,
}

/// The newest advert from each peer.
#[derive(Clone, Debug, Default)]
pub struct AdvertBook {
    seen: HashMap<u64, Seen>,
}

impl AdvertBook {
    /// Keeps `advert` from `peer` if it is newer than the last and not too soon after it.
    pub fn observe(&mut self, peer: u64, advert: VolunteerAdvert, now: Duration) -> bool {
        if let Some(prev) = self.seen.get(&peer) {
            let too_soon = now.saturating_sub(prev.at) < ADVERT_INTERVAL;
            if advert.seq <= prev.advert.seq || too_soon {
                return false;
            }
        }
        self.seen.insert(peer, Seen { advert, at: now });
        true
    }

    /// The peers whose newest advert says they volunteer, with their headroom.
    pub fn volunteers(&self) -> Vec<(u64, Headroom)> {
        let mut out: Vec<(u64, Headroom)> = self
            .seen
            .iter()
            .filter(|(_, s)| s.advert.volunteer)
            .map(|(peer, s)| (*peer, s.advert.headroom))
            .collect();
        out.sort_unstable_by_key(|(peer, _)| *peer);
        out
    }

    pub fn forget(&mut self, peer: u64) {
        self.seen.remove(&peer);
    }
}
