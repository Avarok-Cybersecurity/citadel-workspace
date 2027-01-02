//! The exit's pure state (docs/plans/vpn/07-exit.md): one table of which account holds which
//! addresses, and the three decisions made against it. `answer` is the exit's half of `opening`
//! (every `ask` gets the same answer, so a lost one costs half a second); `admit` checks a
//! client's packet; `owner_of` maps a response back to its client. The same table says whose
//! connections are recorded: exactly theirs whose grant says so (19 §19.4).

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use crate::frame::{Ask, CloseReason, Frame, Grant, RecordsChoice, RefuseReason, Want};
use crate::ip::{addresses, is_internal, is_never_served};
use crate::net::IpNet;
use crate::offer::{Records, ServerOffer, Serves};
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

/// Whether a client's connections can be recorded now.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum CanRecord {
    Yes,
    No,
    /// Not known before the records kept so far were looked at.
    NotYet,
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
    /// The newest round each open client asked with on its connection.
    rounds: HashMap<u64, u64>,
    /// The open clients that made no choice of their own about records.
    followers: HashSet<u64>,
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
            rounds: HashMap::new(),
            followers: HashSet::new(),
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
    /// audience against the authenticated sender, `can_record` whether its connections can be
    /// recorded. `None`: nothing can be said yet, and it asks again in half a second.
    ///
    /// An `ask` older than the newest changes nothing: it is answered with the grant held.
    pub fn answer(
        &mut self,
        cid: u64,
        ask: Ask,
        standing: Standing,
        can_record: CanRecord,
        now: Duration,
    ) -> Option<Frame> {
        if !self.accepting {
            return Some(Frame::Refuse(RefuseReason::Closing));
        }
        if let Some(refusal) = standing.refusal() {
            return Some(Frame::Refuse(refusal));
        }
        if self.rounds.get(&cid).is_some_and(|last| ask.round < *last) {
            return self.opened.get(&cid).cloned().map(Frame::Grant);
        }
        let records = self.offer.records.outcome(ask.records);
        if records != Records::Counts {
            match can_record {
                CanRecord::Yes => {}
                CanRecord::NotYet => return None,
                CanRecord::No => {
                    self.close(cid);
                    return Some(Frame::Refuse(RefuseReason::CannotRecord));
                }
            }
        }
        let v4 = self.v4_for(cid, now);
        let v6 = self.offer.v6_prefix.and_then(|p| p.v6_with_interface(cid));
        if v4.is_none() && v6.is_none() {
            return Some(Frame::Refuse(RefuseReason::OverLimit));
        }
        let routes = match (&self.offer.serves, ask.want) {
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
            round: ask.round,
            records,
        };
        let _ = self.opened.insert(cid, grant.clone());
        let _ = self.rounds.insert(cid, ask.round);
        let _ = match ask.records {
            RecordsChoice::ServerSetting => self.followers.insert(cid),
            RecordsChoice::On | RecordsChoice::Off => self.followers.remove(&cid),
        };
        Some(Frame::Grant(grant))
    }

    /// `cid` is on another connection: nothing late can arrive on this one, and whoever is at its
    /// other end may count its rounds from the start.
    pub fn joined(&mut self, cid: u64) {
        let _ = self.rounds.remove(&cid);
    }

    /// Whether `cid`'s connections are recorded.
    pub fn is_recorded(&self, cid: u64) -> bool {
        let grant = self.opened.get(&cid);
        grant.is_some_and(|grant| grant.records != Records::Counts)
    }

    /// Everyone whose connections are recorded.
    pub fn recorded(&self) -> Vec<u64> {
        let all = self.opened.keys().copied();
        all.filter(|cid| self.is_recorded(*cid)).collect()
    }

    /// Whether `cid` has a tunnel open: from its grant to its close. A connection that comes back
    /// carries on under it, without asking again.
    pub fn is_open(&self, cid: u64) -> bool {
        self.opened.contains_key(&cid)
    }

    /// `cid`'s tunnel ended: nothing passes either way until it is granted again.
    pub fn close(&mut self, cid: u64) {
        let _ = self.opened.remove(&cid);
        let _ = self.rounds.remove(&cid);
        let _ = self.followers.remove(&cid);
    }

    /// Whoever made no choice of their own is recorded from now on, or no longer: what each open
    /// one of them is told. Turned off, it goes on under the new grant. Turned on, its tunnel is
    /// closed: nothing of it is recorded before it asked again and heard what is kept.
    pub fn records_by_default(&mut self, on: bool) -> Vec<(u64, Frame)> {
        if self.offer.records.on == on {
            return Vec::new();
        }
        self.offer.records.on = on;
        if on {
            let followers = std::mem::take(&mut self.followers).into_iter();
            let closed = Frame::Close(CloseReason::RecordsChanged);
            let told = followers.inspect(|cid| self.close(*cid));
            return told.map(|cid| (cid, closed.clone())).collect();
        }
        let records = self.offer.records.outcome(RecordsChoice::ServerSetting);
        let (opened, followers) = (&mut self.opened, &self.followers);
        followers
            .iter()
            .filter_map(|cid| {
                let grant = opened.get_mut(cid)?;
                grant.records = records;
                Some((*cid, Frame::Grant(grant.clone())))
            })
            .collect()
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
