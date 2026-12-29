//! The volunteer's tunnel table (VOLUNTEER-RELAY.md §2.4): which (peer, tunnel id) on one leg
//! maps to which on the other, and the limits on what it forwards: in all, and for any one peer. It holds no keys and
//! never looks inside a datagram (S2): it sees an end and a length, and answers where to send it.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Duration;

use super::peer_shares::PeerShares;
use super::tunnel_types::{ClosedTunnel, Forward, TunnelCloseReason, TunnelEnd, TunnelOpenError};
use super::{NetworkLimits, TokenBucket, VolunteerRelayConfig};
use crate::proto::PathClasses;

use super::tunnel_types::TunnelId;

#[derive(Clone, Debug)]
struct Tunnel {
    a: TunnelEnd,
    c: TunnelEnd,
    classes: PathClasses,
    opened: Duration,
    last_active: Duration,
    bytes_a_to_c: u64,
    bytes_c_to_a: u64,
}

/// Every tunnel a volunteer forwards.
#[derive(Clone, Debug)]
pub struct TunnelTable {
    tunnels: BTreeMap<TunnelId, Tunnel>,
    by_end: HashMap<TunnelEnd, TunnelId>,
    /// Ends this node holds as a tunnel endpoint, never handed out here (`tunnel_reserve`).
    reserved: HashSet<TunnelEnd>,
    next_id: TunnelId,
    next_tid: u32,
    total: TokenBucket,
    limits: NetworkLimits,
    shares: PeerShares,
}

impl TunnelTable {
    pub fn new(cfg: &VolunteerRelayConfig, now: Duration) -> Self {
        Self {
            tunnels: BTreeMap::new(),
            by_end: HashMap::new(),
            reserved: HashSet::new(),
            next_id: 1,
            next_tid: 1,
            total: TokenBucket::new(limits::of(cfg).bandwidth_kbps.total, now),
            limits: limits::of(cfg),
            shares: PeerShares::new(limits::of(cfg).bandwidth_kbps.per_peer),
        }
    }

    /// The open tunnels, in all and those `requester` and `target` are ends of.
    pub fn open_tunnels(&self, requester: u64, target: u64) -> super::OpenTunnels {
        super::OpenTunnels {
            total: self.tunnels.len(),
            requester: self.tunnels_of(requester),
            target: self.tunnels_of(target),
        }
    }

    /// How many open tunnels `peer` is an end of.
    fn tunnels_of(&self, peer: u64) -> usize {
        self.tunnels
            .values()
            .filter(|t| t.a.peer == peer || t.c.peer == peer)
            .count()
    }

    pub fn len(&self) -> usize {
        self.tunnels.len()
    }

    pub fn is_empty(&self) -> bool {
        self.tunnels.is_empty()
    }

    pub fn classes(&self, id: TunnelId) -> Option<PathClasses> {
        self.tunnels.get(&id).map(|t| t.classes)
    }

    /// Opens a tunnel between peers `a` and `c`, with a fresh tunnel id on each leg.
    pub fn open(
        &mut self,
        a: u64,
        c: u64,
        classes: PathClasses,
        now: Duration,
    ) -> Result<(TunnelId, TunnelEnd, TunnelEnd), TunnelOpenError> {
        if a == c {
            return Err(TunnelOpenError::SamePeer);
        }
        if self.tunnels.len() >= self.limits.tunnels.total as usize {
            return Err(TunnelOpenError::AtTunnelCap);
        }
        let per_peer = self.limits.tunnels.per_peer as usize;
        if self.tunnels_of(a) >= per_peer || self.tunnels_of(c) >= per_peer {
            return Err(TunnelOpenError::AtPeerTunnelCap);
        }
        self.shares.join(a, now);
        self.shares.join(c, now);
        let a = self.fresh_end(a);
        let c = self.fresh_end(c);
        let id = self.next_id;
        self.next_id += 1;
        self.by_end.insert(a, id);
        self.by_end.insert(c, id);
        let tunnel = Tunnel {
            a,
            c,
            classes,
            opened: now,
            last_active: now,
            bytes_a_to_c: 0,
            bytes_c_to_a: 0,
        };
        self.tunnels.insert(id, tunnel);
        Ok((id, a, c))
    }

    fn fresh_end(&mut self, peer: u64) -> TunnelEnd {
        loop {
            let end = TunnelEnd {
                peer,
                tid: self.next_tid,
            };
            self.next_tid = self.next_tid.wrapping_add(1).max(1);
            if !self.by_end.contains_key(&end) && !self.reserved.contains(&end) {
                return end;
            }
        }
    }

    /// Every open tunnel and its two ends.
    pub fn ends(&self) -> Vec<(TunnelId, TunnelEnd, TunnelEnd)> {
        self.tunnels.iter().map(|(id, t)| (*id, t.a, t.c)).collect()
    }

    /// The tunnel `end` belongs to.
    pub fn id_of(&self, end: TunnelEnd) -> Option<TunnelId> {
        self.by_end.get(&end).copied()
    }

    /// The other end of `from`'s tunnel, charging nothing.
    pub fn destination(&self, from: TunnelEnd) -> Option<TunnelEnd> {
        let tunnel = self.tunnels.get(self.by_end.get(&from)?)?;
        Some(match from == tunnel.a {
            true => tunnel.c,
            false => tunnel.a,
        })
    }

    /// Where a datagram of `len` bytes arriving on `from` goes at `now`. Both peers' shares and
    /// the volunteer's total must hold it; none is charged for a dropped datagram.
    pub fn forward(&mut self, from: TunnelEnd, len: usize, now: Duration) -> Forward {
        let Some(to) = self.destination(from) else {
            return Forward::Unknown;
        };
        let peers = [from.peer, to.peer];
        if !(self.shares.fit(peers, len, now) && self.total.available(now) >= len as u64) {
            return Forward::OverCap;
        }
        self.shares.take(peers, len, now);
        let _ = self.total.take(len, now);
        self.carry(from, len, now)
    }

    /// As [`Self::forward`] for a VPN frame, which only the VPN gate's own limits charge.
    pub fn carry(&mut self, from: TunnelEnd, len: usize, now: Duration) -> Forward {
        let id = self.by_end.get(&from).copied();
        let Some(tunnel) = id.and_then(|id| self.tunnels.get_mut(&id)) else {
            return Forward::Unknown;
        };
        tunnel.last_active = now;
        match from == tunnel.a {
            true => {
                tunnel.bytes_a_to_c += len as u64;
                Forward::To(tunnel.c)
            }
            false => {
                tunnel.bytes_c_to_a += len as u64;
                Forward::To(tunnel.a)
            }
        }
    }

    pub fn close(
        &mut self,
        id: TunnelId,
        reason: TunnelCloseReason,
        now: Duration,
    ) -> Option<ClosedTunnel> {
        let t = self.tunnels.remove(&id)?;
        self.by_end.remove(&t.a);
        self.by_end.remove(&t.c);
        for peer in [t.a.peer, t.c.peer] {
            if self.tunnels_of(peer) == 0 {
                self.shares.leave(peer);
            }
        }
        Some(ClosedTunnel {
            id,
            between: [t.a.peer, t.c.peer],
            reason,
            bytes_a_to_c: t.bytes_a_to_c,
            bytes_c_to_a: t.bytes_c_to_a,
            duration: now.saturating_sub(t.opened),
        })
    }

    /// Closes every tunnel touching `peer`, for a leg that went away.
    pub fn close_peer(&mut self, peer: u64, now: Duration) -> Vec<ClosedTunnel> {
        let ids: Vec<_> = self
            .tunnels
            .iter()
            .filter(|(_, t)| t.a.peer == peer || t.c.peer == peer)
            .map(|(id, _)| *id)
            .collect();
        self.close_ids(ids, TunnelCloseReason::LegLost, now)
    }

    /// Closes tunnels with no datagram for `idle_timeout`.
    pub fn reap_idle(&mut self, idle_timeout: Duration, now: Duration) -> Vec<ClosedTunnel> {
        let ids: Vec<_> = self
            .tunnels
            .iter()
            .filter(|(_, t)| now.saturating_sub(t.last_active) >= idle_timeout)
            .map(|(id, _)| *id)
            .collect();
        self.close_ids(ids, TunnelCloseReason::Idle, now)
    }

    fn close_ids(
        &mut self,
        ids: Vec<TunnelId>,
        reason: TunnelCloseReason,
        now: Duration,
    ) -> Vec<ClosedTunnel> {
        ids.into_iter()
            .filter_map(|id| self.close(id, reason, now))
            .collect()
    }
}

#[path = "tunnel_reserve.rs"]
mod reserve;

#[path = "tunnel_limits.rs"]
mod limits;
