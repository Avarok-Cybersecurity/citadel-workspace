//! The agent's one Hello (docs/plans/vpn/03 §3.2, 15 §15.6): what this session says about itself
//! on every channel it opens, client-server and peer alike, sent once per channel before the
//! channel is split. What it says is one [`Says`], read per lane: a role is per connection
//! (negotiation_says.rs). A change is the same Hello sent again with the roles and the VPN body
//! replaced, since the lane refuses a Hello that drops a setting already taken in band.
//!
//! Toward an agent or server from before the lane, the channel has none, and the session says
//! nothing: no roles, which is what such a peer reads anyway.

#[cfg(feature = "vpn")]
pub(crate) use crate::kernel::negotiation_says::ExitSays;
pub(crate) use crate::kernel::negotiation_says::{Lane, Says};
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

/// Whether this session relays VPN: the word of the volunteer config the SDK was given, the same
/// one the SDK tells its peers live.
pub(crate) fn relay(volunteer: &VolunteerRelayConfig) -> bool {
    volunteer.vpn_relay()
}

impl Lane {
    fn kind(self) -> ChannelKind {
        match self {
            Lane::Server => ChannelKind::ClientServer,
            Lane::Peer(_) => ChannelKind::Peer,
        }
    }
}

/// This session's Hello on `lane`, saying `says`.
pub(crate) fn hello_for(says: &Says, lane: Lane) -> Hello {
    says.onto(agent_hello(VpnRoles::OFF, lane.kind()), lane)
}

/// What session `cid` says; with no such session, nothing (the channel is unowned and closed).
pub(crate) fn session_says<R: Ratchet>(
    sessions: &RwLock<HashMap<u64, Connection<R>>>,
    cid: u64,
) -> Says {
    sessions
        .read()
        .get(&cid)
        .map_or_else(Says::default, |conn| conn.hellos.says().clone())
}

/// A lane and the Hello last sent on it.
pub(crate) struct Sent<R: Ratchet> {
    pub(crate) lane: NegotiationLane<R>,
    hello: Hello,
    /// What the key exchange proved about a peer; `None` on the client-server lane.
    #[cfg(feature = "vpn")]
    proved: Option<[u8; 32]>,
    /// The other end's latest Hello, once one arrived (negotiation_hear.rs).
    #[cfg(feature = "vpn")]
    heard: Option<Hello>,
    /// The channel's datagram pair, ended with the lane's entry (kernel/datagram_pair_io).
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) pair: Option<citadel_sdk::datagram_pair::PairHandle>,
}

/// Opens `channel`'s lane with this session's Hello for `lane`. `None` on a channel with no lane
/// (an older other end), which is not a failure.
pub(crate) fn open<R: Ratchet>(
    channel: &mut PeerChannel<R>,
    says: &Says,
    lane: Lane,
) -> Option<Sent<R>> {
    let kind = lane.kind();
    let hello = hello_for(says, lane);
    #[cfg(feature = "vpn")]
    let proved = crate::kernel::p2p_kex::proved_identity(channel.peer_kex_identity());
    match channel.open_negotiation(hello.clone()) {
        Ok(lane) => Some(Sent {
            lane,
            hello,
            #[cfg(feature = "vpn")]
            proved,
            #[cfg(feature = "vpn")]
            heard: None,
            #[cfg(not(target_arch = "wasm32"))]
            pair: None,
        }),
        Err(why) => {
            debug!(target: "citadel", "[Negotiation] {kind:?} channel: no lane ({why}); sending no Hello");
            None
        }
    }
}

/// What a session says and the lanes it said it on: the client-server one, and one per peer.
pub(crate) struct Hellos<R: Ratchet> {
    says: Says,
    server: Option<Sent<R>>,
    peers: HashMap<u64, Sent<R>>,
}

impl<R: Ratchet> Hellos<R> {
    pub(crate) fn new(says: Says, server: Option<Sent<R>>) -> Self {
        Self {
            says,
            server,
            peers: HashMap::new(),
        }
    }

    pub(crate) fn says(&self) -> &Says {
        &self.says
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

    /// `peer`'s latest Hello on the channel `connection`: kept while that channel's lane is the
    /// peer's.
    #[cfg(feature = "vpn")]
    pub(crate) fn heard(
        &mut self,
        peer: u64,
        connection: citadel_sdk::citadel_negotiation::ConnectionId,
        hello: Hello,
    ) {
        if let Some(sent) = self.peers.get_mut(&peer) {
            if sent.lane.connection() == connection {
                sent.heard = Some(hello);
            }
        }
    }

    /// What `peer` proved and said on this session's channel with it.
    #[cfg(feature = "vpn")]
    pub(crate) fn heard_from(&self, peer: u64) -> crate::kernel::vpn::usable::Heard<'_> {
        let sent = self.peers.get(&peer);
        crate::kernel::vpn::usable::Heard {
            proved: sent.and_then(|sent| sent.proved),
            hello: sent.and_then(|sent| sent.heard.as_ref()),
        }
    }

    /// The lane of the channel with `peer_cid`, if it has one.
    #[cfg_attr(not(any(feature = "test-seams", feature = "vpn")), allow(dead_code))]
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

    /// Whether this session relays VPN, said again on every lane.
    pub(crate) fn set_relay(&mut self, relay: bool) {
        self.says.relay = relay;
        self.say_again();
    }

    /// The exit this session runs, or none, said again on each lane whose Hello it changes.
    #[cfg(feature = "vpn")]
    pub(crate) fn set_exit(&mut self, exit: Option<ExitSays>) {
        self.says.exit = exit;
        self.say_again();
    }

    /// Says the server's lane's `Hello` again even unchanged: the workspace server answers the
    /// accounts named in it each time it hears them (07 §7.10).
    #[cfg(feature = "vpn")]
    pub(crate) fn restate_to_server(&mut self) {
        if let Some(sent) = &self.server {
            if let Err(why) = sent.lane.resend_hello(sent.hello.clone()) {
                debug!(target: "citadel", "[Negotiation] the server's lane: not restated: {why}");
            }
        }
    }

    fn say_again(&mut self) {
        let says = &self.says;
        let server = self.server.iter_mut().map(|sent| (Lane::Server, sent));
        let peers = self
            .peers
            .iter_mut()
            .map(|(cid, sent)| (Lane::Peer(*cid), sent));
        for (lane, sent) in server.chain(peers) {
            let Some(hello) = says.again(&sent.hello, lane) else {
                continue;
            };
            match sent.lane.resend_hello(hello.clone()) {
                Ok(()) => sent.hello = hello,
                Err(why) => {
                    debug!(target: "citadel", "[Negotiation] {lane:?}: not said again: {why}")
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "negotiation_tests.rs"]
mod tests;
