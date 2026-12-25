//! The agent's one Hello (docs/plans/vpn/03 §3.2, 15 §15.6): what this session says about itself
//! on every channel it opens, client-server and peer alike, sent once per channel before the
//! channel is split. A role that changes is the same Hello sent again with the roles replaced,
//! since the lane refuses a Hello that drops a setting already taken in band.
//!
//! Toward an agent or server from before the lane, the channel has none, and the session says
//! nothing: no roles, which is what such a peer reads anyway.

use crate::kernel::Connection;
use citadel_proto::prelude::NegotiationLane;
use citadel_sdk::citadel_negotiation::{CapabilityBits, Hello, SettingId, VpnRoles};
use citadel_sdk::logging::debug;
use citadel_sdk::prelude::volunteer_relay::VolunteerRelayConfig;
use citadel_sdk::prelude::{PeerChannel, Ratchet};
use parking_lot::RwLock;
use std::collections::HashMap;

/// Which kind of channel a Hello is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChannelKind {
    ClientServer,
    Peer,
}

/// This session's Hello on a channel of `kind`.
pub(crate) fn agent_hello(roles: VpnRoles, kind: ChannelKind) -> Hello {
    let settings = match kind {
        ChannelKind::ClientServer => Vec::new(),
        // The peer connection's datagram pair through our relay (kernel/datagram_pair_io).
        ChannelKind::Peer => vec![(SettingId::DATAGRAM_PAIR, CapabilityBits::IN_BAND)],
    };
    Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, settings).with_vpn_roles(roles)
}

/// The roles this session's account says it has: a relay while the volunteer config the SDK was
/// given relays VPN, the same word the SDK tells its peers live; a server while it runs an exit
/// (`serves_exit`).
pub(crate) fn roles(volunteer: &VolunteerRelayConfig, serves_exit: bool) -> VpnRoles {
    VpnRoles {
        relay: volunteer.vpn_relay(),
        server: serves_exit,
    }
}

/// The roles session `cid` says; with no such session, none (the channel is unowned and closed).
pub(crate) fn session_roles<R: Ratchet>(
    sessions: &RwLock<HashMap<u64, Connection<R>>>,
    cid: u64,
) -> VpnRoles {
    sessions
        .read()
        .get(&cid)
        .map_or(VpnRoles::OFF, |conn| conn.hellos.roles())
}

/// A lane and the Hello last sent on it.
pub(crate) struct Sent<R: Ratchet> {
    pub(crate) lane: NegotiationLane<R>,
    hello: Hello,
    /// The channel's datagram pair, ended with the lane's entry (kernel/datagram_pair_io).
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) pair: Option<citadel_sdk::datagram_pair::PairHandle>,
}

/// Opens `channel`'s lane with this session's Hello. `None` on a channel with no lane (an older
/// other end), which is not a failure.
pub(crate) fn open<R: Ratchet>(
    channel: &mut PeerChannel<R>,
    roles: VpnRoles,
    kind: ChannelKind,
) -> Option<Sent<R>> {
    let hello = agent_hello(roles, kind);
    match channel.open_negotiation(hello.clone()) {
        Ok(lane) => Some(Sent {
            lane,
            hello,
            #[cfg(not(target_arch = "wasm32"))]
            pair: None,
        }),
        Err(why) => {
            debug!(target: "citadel", "[Negotiation] {kind:?} channel: no lane ({why}); sending no Hello");
            None
        }
    }
}

/// A session's roles and the lanes it said them on: the client-server one, and one per peer.
pub(crate) struct Hellos<R: Ratchet> {
    roles: VpnRoles,
    server: Option<Sent<R>>,
    peers: HashMap<u64, Sent<R>>,
}

impl<R: Ratchet> Hellos<R> {
    pub(crate) fn new(roles: VpnRoles, server: Option<Sent<R>>) -> Self {
        Self {
            roles,
            server,
            peers: HashMap::new(),
        }
    }

    pub(crate) fn roles(&self) -> VpnRoles {
        self.roles
    }

    /// The new client-server link's lane, replacing the dropped link's.
    pub(crate) fn server_link(&mut self, sent: Option<Sent<R>>) {
        self.server = sent;
    }

    /// The lane of a peer channel, replacing any earlier channel's with that peer.
    pub(crate) fn peer(&mut self, peer_cid: u64, sent: Option<Sent<R>>) {
        match sent {
            Some(sent) => self.peers.insert(peer_cid, sent),
            None => self.peers.remove(&peer_cid),
        };
    }

    /// The lane of the channel with `peer_cid`, if it has one.
    #[cfg_attr(not(feature = "test-seams"), allow(dead_code))]
    pub(crate) fn peer_lane(&self, peer_cid: u64) -> Option<&NegotiationLane<R>> {
        self.peers.get(&peer_cid).map(|sent| &sent.lane)
    }

    /// Whether the channel with `peer_cid` holds an up datagram pair through our relay.
    pub(crate) fn pair_up(&self, peer_cid: u64) -> bool {
        #[cfg(not(target_arch = "wasm32"))]
        let up = self
            .peers
            .get(&peer_cid)
            .and_then(|sent| sent.pair.as_ref())
            .is_some_and(|pair| pair.is_up());
        #[cfg(target_arch = "wasm32")]
        let up = {
            let _ = peer_cid;
            false
        };
        up
    }

    /// The client-server lane, if the link has one: where the workspace's VPN list arrives.
    #[cfg_attr(not(any(feature = "test-seams", feature = "vpn")), allow(dead_code))]
    pub(crate) fn server_lane(&self) -> Option<&NegotiationLane<R>> {
        self.server.as_ref().map(|sent| &sent.lane)
    }

    /// Takes `roles` and says them again on every lane whose Hello said other ones.
    pub(crate) fn set_roles(&mut self, roles: VpnRoles) {
        self.roles = roles;
        for sent in self.server.iter_mut().chain(self.peers.values_mut()) {
            if sent.hello.vpn_roles() == roles {
                continue;
            }
            let hello = sent.hello.clone().with_vpn_roles(roles);
            match sent.lane.resend_hello(hello.clone()) {
                Ok(()) => sent.hello = hello,
                Err(why) => {
                    debug!(target: "citadel", "[Negotiation] roles not sent again on a lane: {why}")
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "negotiation_tests.rs"]
mod tests;
