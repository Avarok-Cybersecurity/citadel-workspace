//! Which of the agent's own connections go through its tunnel (06 §6.4). The tunnel's own packets
//! never do, nor does the link of its account to its own server, which they may run over. Where that
//! server is the tunnel's other end, nor do the links of the person's other accounts to it: the
//! exit lets nobody at its own machine from inside, and the server learns no new address. An app's
//! sessions to other servers always do: they are the app's traffic, not Citadel's. Everything else
//! goes the way the person chose (`VpnSettings::include_citadel`).
//!
//! Only what this person's agent does changes the answer. A peer, a volunteer or an app may make
//! the agent open a connection; none of them can have one opened outside the tunnel.

use citadel_io::egress::{Side, Use};
use std::collections::{HashMap, HashSet};
use std::net::IpAddr;

use super::other_end::OWN_SERVER;

/// What is known of the machine's one tunnel and of the accounts that ask for it.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct OwnTraffic {
    /// The accounts whose VPN is on, each with whether Citadel's own traffic goes through it too.
    on: HashMap<u64, bool>,
    /// The same of the accounts that are not signed in, as they chose it last.
    saved: HashMap<u64, bool>,
    /// A block is on. It may be for an account that is not signed in yet.
    blocked: bool,
    /// What each of them runs its tunnel over.
    carriers: HashMap<u64, Carriers>,
    /// The server each account is on, as `server_host` writes it.
    servers: HashMap<u64, String>,
    /// The accounts apps hold on other servers.
    apps: HashSet<u64>,
    /// The tunnel's own addresses, while it is up.
    inside: Vec<IpAddr>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct Carriers {
    /// The tunnel's server, and while it moves the one it moves to.
    servers: HashSet<u64>,
    /// The contact who carries the way there.
    volunteer: Option<u64>,
}

impl OwnTraffic {
    /// Where a connection for `what` goes; `None` when nobody said what it is for.
    pub(crate) fn side(&self, what: Option<Use>) -> Side {
        let account = |cid: u64| self.on.contains_key(&cid) || self.saved.contains_key(&cid);
        let outside = match what {
            Some(
                Use::Server { cid }
                | Use::Peer {
                    session_cid: cid, ..
                },
            ) if self.apps.contains(&cid) && !account(cid) => false,
            _ if !self.includes_citadel() => true,
            Some(Use::Server { cid }) => account(cid) || self.is_at_the_exit(cid),
            Some(Use::Peer {
                session_cid,
                peer_cid,
            }) => account(session_cid) && self.carries(session_cid, peer_cid),
            None => false,
        };
        match outside {
            true => Side::Outside,
            false => Side::Through,
        }
    }

    /// Whether a connection for `what` waits until the tunnel is up: made before, it would show a
    /// contact this computer's address. The workspace's server relays for the two meanwhile.
    pub(crate) fn waits(&self, what: Option<Use>) -> bool {
        let contact = matches!(what, Some(Use::Peer { .. }));
        contact && self.inside.is_empty() && self.side(what) == Side::Through
    }

    /// Whether Citadel's own traffic goes through the VPN too, which also keeps this computer's
    /// address from other members.
    pub(crate) fn includes_citadel(&self) -> bool {
        let on = |of: &HashMap<u64, bool>| of.values().any(|include| *include);
        on(&self.on) || (self.blocked && on(&self.saved))
    }

    /// Whether the other end of a connection for `what` may be told `address`, one of this
    /// computer's.
    pub(crate) fn offers(&self, what: Option<Use>, address: IpAddr) -> bool {
        address.is_loopback()
            || self.inside.contains(&address)
            || self.side(what) == Side::Outside
            || !self.includes_citadel()
    }

    /// Whether account `cid`'s server is itself the exit of the tunnel, by another account's link.
    fn is_at_the_exit(&self, cid: u64) -> bool {
        let ends_there = |account: &u64| {
            let host = self.servers.get(account);
            host.is_some() && host == self.servers.get(&cid)
        };
        self.carriers
            .iter()
            .any(|(account, by)| by.servers.contains(&OWN_SERVER) && ends_there(account))
    }

    /// Account `cid` is on the server `host`.
    pub(crate) fn on_server(&mut self, cid: u64, host: String) {
        self.servers.insert(cid, host);
    }

    fn carries(&self, account: u64, peer: u64) -> bool {
        self.carriers
            .get(&account)
            .is_some_and(|by| by.servers.contains(&peer) || by.volunteer == Some(peer))
    }

    /// Account `cid`'s choice: `None` while its VPN is off.
    pub(crate) fn chose(&mut self, cid: u64, include: Option<bool>) {
        self.saved.remove(&cid);
        match include {
            Some(include) => {
                self.on.insert(cid, include);
            }
            None => {
                self.on.remove(&cid);
                self.carriers.remove(&cid);
            }
        }
    }

    /// What account `cid`, which is not signed in, chose last with its VPN on.
    pub(crate) fn saved(&mut self, cid: u64, include: bool) {
        self.saved.insert(cid, include);
    }

    /// Account `cid` signs in, so what it chose counts, from its first connection on.
    pub(crate) fn signs_in(&mut self, cid: u64) {
        if let Some(include) = self.saved.remove(&cid) {
            self.on.insert(cid, include);
        }
    }

    /// The person signed account `cid` out: what it chose counts again once it is back.
    pub(crate) fn signed_out(&mut self, cid: u64) {
        if let Some(include) = self.on.remove(&cid) {
            self.saved.insert(cid, include);
        }
        self.carriers.remove(&cid);
    }

    pub(crate) fn blocked(&mut self, blocked: bool) {
        self.blocked = blocked;
    }

    /// Account `cid`'s tunnel was turned off. What it saved, if it did, says what it chose.
    pub(crate) fn turned_off(&mut self, cid: u64) {
        self.on.remove(&cid);
        self.carriers.remove(&cid);
    }

    /// An app signs in to another server as `cid`. False, and nothing is noted, when that account
    /// has a VPN of its own: its link carries the tunnel, so it cannot go through it.
    pub(crate) fn app(&mut self, cid: u64) -> bool {
        let own = self.on.contains_key(&cid) || self.saved.contains_key(&cid);
        if !own {
            self.apps.insert(cid);
        }
        !own
    }

    /// Account `cid`'s tunnel is about to be opened toward `server`.
    pub(crate) fn toward(&mut self, cid: u64, server: u64) {
        self.carriers.entry(cid).or_default().servers.insert(server);
    }

    /// Account `cid`'s tunnel runs through `server` alone, on a way that `volunteer` carries if
    /// anybody does. One whose link goes through the tunnel cannot carry it, whoever says so.
    pub(crate) fn runs(&mut self, cid: u64, server: u64, volunteer: Option<u64>) {
        let includes = self.includes_citadel();
        let by = self.carriers.entry(cid).or_default();
        by.servers = HashSet::from([server]);
        if !includes || volunteer.is_none() {
            by.volunteer = volunteer;
        }
    }

    /// The tunnel is up with these `addresses`; with none it is down.
    pub(crate) fn inside(&mut self, addresses: Vec<IpAddr>) {
        self.inside = addresses;
    }
}

#[cfg(test)]
#[path = "own_traffic_tests.rs"]
mod tests;
