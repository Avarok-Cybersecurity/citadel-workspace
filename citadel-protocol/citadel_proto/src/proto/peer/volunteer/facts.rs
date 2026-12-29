//! What a session knows of each peer for volunteer relaying, kept current by each pair's link
//! (`pair`) and read by the driver as its [`PeerDirectory`]. A peer appears only while its pair
//! is live, so presence means "a registered peer of this account, connected now". One server is
//! one tenant's workspace, so every such peer is in the same workspace; a trusted node's
//! membership is the application's to tell, and without its check that scope admits nobody.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use citadel_io::RwLock;
use citadel_types::proto::volunteer::{LegState, PeerDirectory, RelayScope};
use citadel_types::proto::PathMeasurement;

use crate::constants::{protocol_version_at_least, PEER_RELAY_SINCE, VOLUNTEER_VPN_SINCE};

/// One live peer, as its pair last saw it.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct PeerFacts {
    pub(crate) version: Option<u32>,
    /// Traffic rides a direct route now.
    pub(crate) direct: bool,
    /// That route's largest datagram, from its transport.
    pub(crate) max_datagram: Option<usize>,
    pub(crate) rtt: Option<Duration>,
}

/// The application's answer to "is `peer` a member of trusted node `node`?".
pub type TrustedNodeCheck = Arc<dyn Fn(u64, &str) -> bool + Send + Sync>;

#[derive(Clone)]
pub(crate) struct LivePeers {
    peers: Arc<RwLock<HashMap<u64, PeerFacts>>>,
    /// Each direct leg's measured loss, kept apart from the facts: it moves with every reading,
    /// and no leg decision turns on it, only relay health (`relay_fault`).
    leg_loss: Arc<RwLock<HashMap<u64, f64>>>,
    trusted: Arc<RwLock<Option<TrustedNodeCheck>>>,
}

impl LivePeers {
    pub(crate) fn new(trusted: Option<TrustedNodeCheck>) -> Self {
        Self {
            peers: Arc::default(),
            leg_loss: Arc::default(),
            trusted: Arc::new(RwLock::new(trusted)),
        }
    }

    /// The application's check for trusted-node scopes, or `None` to admit nobody by one.
    pub(crate) fn set_trusted(&self, trusted: Option<TrustedNodeCheck>) {
        *self.trusted.write() = trusted;
    }

    /// Records `peer`'s facts; true when they differ from what was held.
    pub(crate) fn update(&self, peer: u64, facts: PeerFacts) -> bool {
        self.peers.write().insert(peer, facts) != Some(facts)
    }

    pub(crate) fn remove(&self, peer: u64) {
        self.peers.write().remove(&peer);
        self.leg_loss.write().remove(&peer);
    }

    /// The loss measured on the direct leg to `peer`, or `None` for none.
    pub(crate) fn set_leg_loss(&self, peer: u64, loss_pct: Option<f64>) {
        let mut held = self.leg_loss.write();
        match loss_pct {
            Some(loss) => drop(held.insert(peer, loss)),
            None => drop(held.remove(&peer)),
        }
    }

    /// The leg to `peer` as relay health weighs it: its loss alone, while direct.
    pub(crate) fn leg_measurement(&self, peer: u64) -> PathMeasurement {
        let direct = self.get(peer).is_some_and(|f| f.direct);
        PathMeasurement {
            loss_pct: self.leg_loss.read().get(&peer).copied().filter(|_| direct),
            ..PathMeasurement::NONE
        }
    }

    fn get(&self, peer: u64) -> Option<PeerFacts> {
        self.peers.read().get(&peer).copied()
    }
}

/// A directory that can also name the peers it holds, for the volunteer's adverts.
pub(crate) trait KnownPeers: PeerDirectory {
    fn known(&self) -> Vec<u64>;
}

impl KnownPeers for LivePeers {
    fn known(&self) -> Vec<u64> {
        self.peers.read().keys().copied().collect()
    }
}

impl PeerDirectory for LivePeers {
    fn at_gate(&self, peer: u64) -> bool {
        self.get(peer)
            .is_some_and(|f| protocol_version_at_least(f.version, PEER_RELAY_SINCE))
    }

    fn at_vpn_tag(&self, peer: u64) -> bool {
        self.get(peer)
            .is_some_and(|f| protocol_version_at_least(f.version, VOLUNTEER_VPN_SINCE))
    }

    fn leg(&self, peer: u64) -> LegState {
        match self.get(peer) {
            Some(f) if f.direct => LegState::Direct,
            Some(_) => LegState::NotDirect,
            None => LegState::NotMyPeer,
        }
    }

    fn leg_datagram(&self, peer: u64) -> Option<usize> {
        self.get(peer).filter(|f| f.direct)?.max_datagram
    }

    fn rtt(&self, peer: u64) -> Option<Duration> {
        self.get(peer).filter(|f| f.direct)?.rtt
    }

    fn in_scope(&self, peer: u64, scope: &RelayScope) -> bool {
        if self.get(peer).is_none() {
            return false;
        }
        match scope {
            RelayScope::SameWorkspace => true,
            RelayScope::TrustedNode(node) => {
                self.trusted.read().as_ref().is_some_and(|t| t(peer, node))
            }
        }
    }

    fn live(&self, peer: u64) -> bool {
        self.get(peer).is_some()
    }
}
