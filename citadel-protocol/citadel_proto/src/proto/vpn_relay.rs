//! The server relay's VPN gate (docs/plans/vpn/08-relay-and-paths.md §8.1, §8.4, decision 8): a
//! packet tagged VPN is relayed only when this build has the `vpn` feature, the server's path
//! policy, with the workspace admin's choice applied (`PathPolicy::with_vpn_classes`), lets its
//! own relay carry the `Vpn` class (never on a hosted server), and the server's VPN relay limits have room, in all
//! and for the sending client. The admin's choice is held here, shared by every session, so a
//! change applies at once to relaying and to the policy each client is sent at its next connect.
//! It starts off: VPN stays off our relays. The limits default to unlimited (the owner's default).

use crate::proto::packet::packet_flags::cmd::{aux::udp, primary};
use citadel_io::time::Instant;
use citadel_io::Mutex;
use citadel_types::proto::volunteer::VpnRelayLimits;
use citadel_types::proto::vpn::{VpnDrop, VpnDrops, VpnRelayGate};
use citadel_types::proto::{PathClass, PathKind, PathPolicy};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// A wasm build is treated as hosted: it runs only in the browser host (docs/plans/vpn/08 §8.2).
const HOSTED: bool = cfg!(target_family = "wasm");

/// A build without the `vpn` feature carries VPN on no path, and tells its clients so.
const BUILT: bool = cfg!(feature = "vpn");

/// Whether this server's policy lets it relay VPN-tagged packets between two of its clients.
pub(crate) fn server_relays_vpn(policy: Option<&PathPolicy>) -> bool {
    BUILT
        && policy.is_some_and(|p| {
            let relay = p.rule(PathKind::ServerRelay);
            relay.enabled && relay.classes.contains(PathClass::Vpn)
        })
}

/// One server's VPN relay gate: every session holds a clone, so the limits are the server's.
#[derive(Clone)]
pub struct ServerVpnRelay {
    epoch: Instant,
    gate: Arc<Mutex<VpnRelayGate>>,
    /// The workspace admin's switch: whether VPN may ride the relays the workspace provides.
    through_relays: Arc<AtomicBool>,
}

impl ServerVpnRelay {
    pub fn new(limits: VpnRelayLimits) -> Self {
        Self {
            epoch: Instant::now(),
            gate: Arc::new(Mutex::new(VpnRelayGate::new(limits, Default::default()))),
            through_relays: Arc::new(AtomicBool::new(false)),
        }
    }

    /// New limits for every session of this server.
    pub fn set_limits(&self, limits: VpnRelayLimits) {
        self.gate.lock().set_limits(limits, self.epoch.elapsed());
    }

    /// The workspace admin's switch: whether VPN may ride the relays the workspace provides.
    /// A hosted server opens only TURN to it, never its own relay (`PathPolicy::carries_vpn`).
    pub fn allow_through_relays(&self, allowed: bool) {
        self.through_relays.store(allowed, Ordering::Release);
    }

    pub fn through_relays(&self) -> bool {
        self.through_relays.load(Ordering::Acquire)
    }

    /// `base`, the operator's policy, with the VPN class placed for this server.
    pub fn policy(&self, base: Option<&PathPolicy>) -> Option<PathPolicy> {
        base.map(|p| p.with_vpn_classes(HOSTED, self.through_relays(), BUILT))
    }

    /// VPN packets this server's relay dropped, by reason.
    pub fn drops(&self) -> VpnDrops {
        self.gate.lock().drops()
    }

    /// Whether a relayed packet with this header and length goes on, under `base`, the operator's
    /// policy. Everything but a VPN-tagged datagram does, uncounted.
    pub(crate) fn admit(
        &self,
        (cmd_primary, cmd_aux): (u8, u8),
        sender: u64,
        len: usize,
        base: Option<&PathPolicy>,
    ) -> Result<(), VpnDrop> {
        let tagged_vpn = cmd_primary == primary::UDP && cmd_aux == udp::VPN;
        // Only a tagged packet pays for applying the admin's choice; the decision is the one the
        // clients' datagram pairs read from the policy they are sent.
        let relays = tagged_vpn && server_relays_vpn(self.policy(base).as_ref());
        let now = self.epoch.elapsed();
        self.gate.lock().admit(tagged_vpn, relays, sender, len, now)
    }
}

/// The owner's default: unlimited.
impl Default for ServerVpnRelay {
    fn default() -> Self {
        Self::new(VpnRelayLimits::UNLIMITED)
    }
}

#[cfg(test)]
#[path = "vpn_relay_tests.rs"]
mod tests;
