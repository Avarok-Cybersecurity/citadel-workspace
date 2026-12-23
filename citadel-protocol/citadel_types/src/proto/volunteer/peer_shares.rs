//! Each peer's share of a volunteer's bandwidth: one bucket per peer with a tunnel open, charged
//! for every datagram of every tunnel that peer is an end of (VOLUNTEER-RELAY.md §1.4). How many
//! tunnels a peer holds is read from the table itself, never counted twice.

use std::collections::HashMap;
use std::time::Duration;

use super::TokenBucket;

#[derive(Clone, Debug)]
pub(super) struct PeerShares {
    kbps: u32,
    buckets: HashMap<u64, TokenBucket>,
}

impl PeerShares {
    pub(super) fn new(kbps: u32) -> Self {
        Self {
            kbps,
            buckets: HashMap::new(),
        }
    }

    /// `peer` has a tunnel open: it draws on a share of its own, full at first.
    pub(super) fn join(&mut self, peer: u64, now: Duration) {
        let kbps = self.kbps;
        let _ = self
            .buckets
            .entry(peer)
            .or_insert_with(|| TokenBucket::new(kbps, now));
    }

    /// `peer`'s last tunnel closed.
    pub(super) fn leave(&mut self, peer: u64) {
        let _ = self.buckets.remove(&peer);
    }

    /// Whether `len` bytes fit in each of `peers`' shares at `now`; takes nothing.
    pub(super) fn fit(&mut self, peers: [u64; 2], len: usize, now: Duration) -> bool {
        peers.iter().all(|peer| match self.buckets.get_mut(peer) {
            Some(bucket) => bucket.available(now) >= len as u64,
            None => false,
        })
    }

    /// Takes `len` bytes from each of `peers`' shares; call only after [`Self::fit`].
    pub(super) fn take(&mut self, peers: [u64; 2], len: usize, now: Duration) {
        for peer in peers {
            if let Some(bucket) = self.buckets.get_mut(&peer) {
                let _ = bucket.take(len, now);
            }
        }
    }

    /// A new per-peer rate: every share starts again, full, at it.
    pub(super) fn set_rate(&mut self, kbps: u32, now: Duration) {
        self.kbps = kbps;
        for bucket in self.buckets.values_mut() {
            *bucket = TokenBucket::new(kbps, now);
        }
    }
}
