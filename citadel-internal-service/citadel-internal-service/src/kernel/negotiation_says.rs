//! What this session says about VPN, from which each lane's `Hello` is made (docs/plans/vpn/03
//! §3.1, §3.4). A role is per connection: the relay bit is the same on every lane, but `server`,
//! with its offer, is said to the workspace server always and to a peer that may use the exit or
//! that it is offered to by name. Every other peer hears `off`.

use citadel_sdk::citadel_negotiation::{Hello, VpnRoles};
#[cfg(feature = "vpn")]
use citadel_sdk::{
    citadel_negotiation::SettingId,
    vpn::citadel_vpn::{AccountSays, ServerOffer, VpnHelloBody},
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
    /// The computers the workspace server is asked to confirm this account to (07 §7.10).
    #[cfg(feature = "vpn")]
    pub(crate) confirm_me_to: BTreeSet<u64>,
    /// The last round of what is asked of the workspace server (kernel/vpn/standings).
    #[cfg(feature = "vpn")]
    pub(crate) round: u64,
    /// Whether the workspace server of the session's link confirms members.
    #[cfg(feature = "vpn")]
    pub(crate) server_confirms: bool,
    /// Whether it is known to be the account's workspace: until then it hears of no computer.
    #[cfg(feature = "vpn")]
    pub(crate) server_known: bool,
}

/// A running exit, as its lanes hear of it.
#[cfg(feature = "vpn")]
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ExitSays {
    /// The offer, the same on every lane that hears it, so its digest is the one the workspace
    /// server advertises.
    pub(crate) offer: ServerOffer,
    /// The peers who hear the offer now.
    pub(crate) users: BTreeSet<u64>,
    /// The rooms and offices it is offered to: said to the workspace server alone (07 §7.10).
    pub(crate) rooms: Vec<String>,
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

    /// The offer as the VPN body, with what the account asks on the server's lane; a body an
    /// earlier `Hello` carried is emptied when neither is said any more.
    #[cfg(feature = "vpn")]
    fn with_offer(&self, hello: Hello, lane: Lane) -> Hello {
        let offer = self.offer_for(lane);
        let account = match lane {
            Lane::Server => self.account(),
            Lane::Peer(_) => None,
        };
        if offer.is_none() && account.is_none() && hello.body(SettingId::VPN).is_none() {
            return hello;
        }
        let body = VpnHelloBody {
            offer: offer.cloned(),
            account,
            ..VpnHelloBody::default()
        };
        hello.with_body(SettingId::VPN, body.encode())
    }

    /// What the account tells a workspace server that confirms members: nothing while it neither
    /// uses another's VPN nor offers its own, which withdraws what it asked before.
    #[cfg(feature = "vpn")]
    fn account(&self) -> Option<AccountSays> {
        let speaks = self.exit.is_some() || !self.confirm_me_to.is_empty();
        (self.server_confirms && self.server_known && speaks).then(|| AccountSays {
            round: self.round,
            confirm_me_to: self.confirm_me_to.clone(),
            offered_in: self
                .exit
                .as_ref()
                .map_or_else(Vec::new, |exit| exit.rooms.clone()),
        })
    }

    /// The Hello that takes back all `said` told the workspace server, and its round, which the
    /// server names once it heard it. `None` when nothing was told.
    #[cfg(feature = "vpn")]
    pub(crate) fn goodbye(&self, said: &Hello) -> Option<(Hello, u64)> {
        if !self.server_confirms || !self.server_known || said.body(SettingId::VPN).is_none() {
            return None;
        }
        let round = self.round + 1;
        let body = VpnHelloBody {
            account: Some(AccountSays {
                round,
                confirm_me_to: BTreeSet::new(),
                offered_in: Vec::new(),
            }),
            ..VpnHelloBody::default()
        };
        let nothing = VpnRoles {
            relay: self.relay,
            server: false,
        };
        let hello = said.clone().with_vpn_roles(nothing);
        Some((hello.with_body(SettingId::VPN, body.encode()), round))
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
