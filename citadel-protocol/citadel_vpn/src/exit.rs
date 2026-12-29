//! The exit's pure state (docs/plans/vpn/07-exit.md): one table of which account holds which
//! addresses, and the three decisions made against it. `answer` is the exit's half of `opening`
//! (every `ask` gets the same answer, so a lost one costs half a second); `admit` checks a
//! client's packet; `owner_of` maps a response back to its client.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use crate::frame::{Frame, Grant, RefuseReason, Want};
use crate::ip::{addresses, is_internal, is_never_served};
use crate::net::IpNet;
use crate::offer::{ServerOffer, Serves};
use crate::standing::Standing;

/// How long a v4 address stays with an account after its last use, so a reconnect keeps it.
pub const V4_HOLD: Duration = Duration::from_secs(24 * 60 * 60);

/// Why `admit` dropped a packet.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum AdmitRefusal {
    Malformed,
    /// The sender has no grant.
    NotOpened,
    /// The source is not the address granted to this sender: spoofing.
    Spoofed,
    /// A destination the exit's policy blocks.
    Blocked,
}

/// The exit's table.
#[derive(Debug)]
pub struct ExitTable {
    offer: ServerOffer,
    block_internal: bool,
    accepting: bool,
    v4: HashMap<u64, (Ipv4Addr, Duration)>,
    by_v4: HashMap<Ipv4Addr, u64>,
    opened: HashMap<u64, Grant>,
}

impl ExitTable {
    /// `block_internal`: whether private, loopback, link-local and multicast destinations are
    /// refused (07 §7.6; on by default in the exit's policy, which says so explicitly).
    pub fn new(offer: ServerOffer, block_internal: bool) -> Self {
        Self {
            offer,
            block_internal,
            accepting: true,
            v4: HashMap::new(),
            by_v4: HashMap::new(),
            opened: HashMap::new(),
        }
    }

    /// The role went `off`: every later `ask` is refused, so no client sends into nothing.
    pub fn stop(&mut self) {
        self.accepting = false;
    }

    fn v4_for(&mut self, cid: u64, now: Duration) -> Option<(Ipv4Addr, u8)> {
        let pool = self.offer.v4_pool?;
        self.v4
            .retain(|_, (_, last)| now.saturating_sub(*last) < V4_HOLD);
        self.by_v4.retain(|_, owner| self.v4.contains_key(owner));
        let addr = match self.v4.get(&cid) {
            Some((addr, _)) => *addr,
            // Host 0 is the network and host 1 the exit's own end of the device.
            None => (2..)
                .map_while(|n| pool.v4_host(n))
                .find(|a| !self.by_v4.contains_key(a))?,
        };
        self.v4.insert(cid, (addr, now));
        self.by_v4.insert(addr, cid);
        Some((addr, pool.prefix()))
    }

    /// The exit's answer to `cid`'s `ask`. `standing` is the caller's check of the offer's
    /// audience against the authenticated sender.
    pub fn answer(&mut self, cid: u64, want: Want, standing: Standing, now: Duration) -> Frame {
        if !self.accepting {
            return Frame::Refuse(RefuseReason::Closing);
        }
        if let Some(refusal) = standing.refusal() {
            return Frame::Refuse(refusal);
        }
        let v4 = self.v4_for(cid, now);
        let v6 = self.offer.v6_prefix.and_then(|p| p.v6_with_interface(cid));
        if v4.is_none() && v6.is_none() {
            return Frame::Refuse(RefuseReason::OverLimit);
        }
        let routes = match (&self.offer.serves, want) {
            (Serves::Networks(nets), _) => nets.clone(),
            (Serves::Internet, Want::Everything) => {
                let all = |a: &str| IpNet::new(a.parse().expect("literal"), 0).expect("literal");
                let mut r = Vec::new();
                v4.is_some().then(|| r.push(all("0.0.0.0")));
                v6.is_some().then(|| r.push(all("::")));
                r
            }
            (Serves::Internet, Want::ServedNetworks) => Vec::new(),
        };
        let grant = Grant {
            v4,
            v6,
            resolvers: self.offer.resolvers.clone(),
            routes,
            mtu: self.offer.mtu,
        };
        self.opened.insert(cid, grant.clone());
        Frame::Grant(grant)
    }

    /// Whether `cid` has a tunnel open: from its grant to its close. A connection that comes back
    /// carries on under it, without asking again.
    pub fn is_open(&self, cid: u64) -> bool {
        self.opened.contains_key(&cid)
    }

    /// `cid`'s tunnel ended: nothing passes either way until it is granted again.
    pub fn close(&mut self, cid: u64) {
        let _ = self.opened.remove(&cid);
    }

    /// Whether `cid`'s packet may go out.
    pub fn admit(&self, cid: u64, packet: &[u8]) -> Result<(), AdmitRefusal> {
        let (src, dst) = addresses(packet).ok_or(AdmitRefusal::Malformed)?;
        let grant = self.opened.get(&cid).ok_or(AdmitRefusal::NotOpened)?;
        let own = match src {
            IpAddr::V4(a) => grant.v4.is_some_and(|(g, _)| g == a),
            IpAddr::V6(a) => grant.v6 == Some(a),
        };
        if !own {
            return Err(AdmitRefusal::Spoofed);
        }
        let resolver = self.offer.resolvers.contains(&dst);
        let blocked = is_never_served(dst) || (self.block_internal && is_internal(dst));
        if blocked && !resolver {
            return Err(AdmitRefusal::Blocked);
        }
        Ok(())
    }

    /// The client a response addressed to `dst` belongs to.
    pub fn owner_of(&self, dst: IpAddr) -> Option<u64> {
        let cid = match dst {
            IpAddr::V4(a) => *self.by_v4.get(&a)?,
            IpAddr::V6(a) => {
                let prefix = self.offer.v6_prefix?;
                prefix.contains(dst).then_some(u128::from(a) as u64)?
            }
        };
        self.opened.contains_key(&cid).then_some(cid)
    }
}
