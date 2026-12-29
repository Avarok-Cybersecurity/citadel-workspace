//! What this session says about VPN, from which each lane's `Hello` is made (docs/plans/vpn/03
//! §3.1, §3.4). A role is per connection: the relay bit is the same on every lane, but `server`,
//! with its offer, is said to the workspace server always and to a peer only once that peer may
//! use the exit. Every other peer hears `off`.

use citadel_sdk::citadel_negotiation::{Hello, VpnRoles};
#[cfg(feature = "vpn")]
use citadel_sdk::{
    citadel_negotiation::SettingId,
    vpn::citadel_vpn::{ServerOffer, VpnHelloBody},
};
#[cfg(feature = "vpn")]
use std::collections::BTreeSet;

/// Whom a `Hello` is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Lane {
    /// The session's link to its workspace server.
    Server,
    /// The channel with this peer.
    Peer(u64),
}

/// What this session says about VPN.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Says {
    /// The volunteer config's VPN relay word, the one the SDK tells its peers.
    pub(crate) relay: bool,
    /// The exit this session runs, while it runs.
    #[cfg(feature = "vpn")]
    pub(crate) exit: Option<ExitSays>,
}

/// A running exit, as its lanes hear of it.
#[cfg(feature = "vpn")]
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ExitSays {
    /// The offer, the same on every lane that hears it, so its digest is the one the workspace
    /// server advertises.
    pub(crate) offer: ServerOffer,
    /// The peers who may use it now.
    pub(crate) users: BTreeSet<u64>,
    /// For a workspace audience, the accounts the workspace server is asked about (07 §7.10):
    /// named to it alone, never to a peer.
    pub(crate) asks: Option<Vec<u64>>,
}

impl Says {
    /// `hello` saying this for `lane`: its roles replaced and, with `server`, its offer as the
    /// VPN body.
    pub(crate) fn onto(&self, hello: Hello, lane: Lane) -> Hello {
        let roles = VpnRoles {
            relay: self.relay,
            server: self.serves(lane),
        };
        let hello = hello.with_vpn_roles(roles);
        #[cfg(feature = "vpn")]
        let hello = self.with_offer(hello, lane);
        hello
    }

    /// The Hello `said` on `lane` becomes once this is said there, or `None` when it already says
    /// it: only a lane whose Hello changes is sent one again.
    pub(crate) fn again(&self, said: &Hello, lane: Lane) -> Option<Hello> {
        let hello = self.onto(said.clone(), lane);
        (hello != *said).then_some(hello)
    }

    #[cfg(feature = "vpn")]
    fn serves(&self, lane: Lane) -> bool {
        self.offer_for(lane).is_some()
    }

    /// A build without VPN runs no exit.
    #[cfg(not(feature = "vpn"))]
    fn serves(&self, _lane: Lane) -> bool {
        false
    }

    /// The offer as the VPN body, with the accounts asked about on the server's lane; a body an
    /// earlier `Hello` carried is emptied when neither is said any more.
    #[cfg(feature = "vpn")]
    fn with_offer(&self, hello: Hello, lane: Lane) -> Hello {
        let offer = self.offer_for(lane);
        let asks = match lane {
            Lane::Server => self.exit.as_ref().and_then(|exit| exit.asks.clone()),
            Lane::Peer(_) => None,
        };
        if offer.is_none() && asks.is_none() && hello.body(SettingId::VPN).is_none() {
            return hello;
        }
        let body = VpnHelloBody {
            offer: offer.cloned(),
            advertised: None,
            asks,
            verdicts: None,
            server_key: None,
        };
        hello.with_body(SettingId::VPN, body.encode())
    }

    #[cfg(feature = "vpn")]
    fn offer_for(&self, lane: Lane) -> Option<&ServerOffer> {
        let exit = self.exit.as_ref()?;
        match lane {
            Lane::Server => Some(&exit.offer),
            Lane::Peer(peer) => exit.users.contains(&peer).then_some(&exit.offer),
        }
    }
}

#[cfg(all(test, feature = "vpn"))]
#[path = "negotiation_says_tests.rs"]
mod tests;
