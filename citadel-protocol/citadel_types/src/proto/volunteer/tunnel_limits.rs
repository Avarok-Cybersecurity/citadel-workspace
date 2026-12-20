//! The tunnel table taking new limits, and the emergency stop.

use std::collections::HashMap;
use std::time::Duration;

use super::super::tunnel_types::{ClosedTunnel, TunnelCloseReason, TunnelId};
use super::super::{NetworkLimits, TokenBucket, VolunteerRelayConfig};
use super::TunnelTable;

pub(super) fn of(cfg: &VolunteerRelayConfig) -> NetworkLimits {
    cfg.limits().network
}

impl TunnelTable {
    /// Takes new limits. Tunnels past them close newest first, with `CapLowered`: the oldest are
    /// kept while they fit the total and both their peers' limits.
    pub fn apply(&mut self, cfg: &VolunteerRelayConfig, now: Duration) -> Vec<ClosedTunnel> {
        if !cfg.enabled() {
            return self.stop(now);
        }
        self.limits = of(cfg);
        self.total = TokenBucket::new(self.limits.bandwidth_kbps.total, now);
        self.shares
            .set_rate(self.limits.bandwidth_kbps.per_peer, now);
        let ids = self.past_limits();
        self.close_ids(ids, TunnelCloseReason::CapLowered, now)
    }

    /// The tunnels the limits no longer hold, newest first.
    fn past_limits(&self) -> Vec<TunnelId> {
        let (total, per_peer) = (
            self.limits.tunnels.total as usize,
            self.limits.tunnels.per_peer as usize,
        );
        let mut kept: HashMap<u64, usize> = HashMap::new();
        let mut kept_total = 0;
        let mut past = Vec::new();
        for (id, t) in &self.tunnels {
            let (a, c) = (t.a.peer, t.c.peer);
            let room = |peer| kept.get(&peer).copied().unwrap_or(0) < per_peer;
            match kept_total < total && room(a) && room(c) {
                true => {
                    kept_total += 1;
                    *kept.entry(a).or_insert(0) += 1;
                    *kept.entry(c).or_insert(0) += 1;
                }
                false => past.push(*id),
            }
        }
        past.reverse();
        past
    }

    /// The emergency stop: every tunnel closes at once with `VolunteerStopped`.
    pub fn stop(&mut self, now: Duration) -> Vec<ClosedTunnel> {
        self.limits.tunnels.total = 0;
        let ids: Vec<_> = self.tunnels.keys().copied().collect();
        self.close_ids(ids, TunnelCloseReason::VolunteerStopped, now)
    }
}
