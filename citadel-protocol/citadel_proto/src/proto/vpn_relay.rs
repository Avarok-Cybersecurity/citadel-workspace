//! The server relay's VPN gate (docs/plans/vpn/08-relay-and-paths.md §8.1, §8.4, decision 8): a
//! packet tagged VPN is relayed only when this build has the `vpn` feature, the server's path
//! policy lets its own relay carry the `Vpn` class, and the server's VPN relay limits have room,
//! in all and for the sending client. The admin's choice is the policy, so there is no second
//! switch; the shipped policy leaves it out, which keeps VPN off our relays. The limits default to
//! unlimited (the owner's default) and are shared by every session of the server.

use crate::proto::packet::packet_flags::cmd::{aux::udp, primary};
use citadel_io::time::Instant;
use citadel_io::Mutex;
use citadel_types::proto::volunteer::VpnRelayLimits;
use citadel_types::proto::vpn::{VpnDrop, VpnDrops, VpnRelayGate};
use citadel_types::proto::{PathClass, PathKind, PathPolicy};
use std::sync::Arc;

/// Whether this server's policy lets it relay VPN-tagged packets between two of its clients.
pub(crate) fn server_relays_vpn(policy: Option<&PathPolicy>) -> bool {
    cfg!(feature = "vpn")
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
}

impl ServerVpnRelay {
    pub fn new(limits: VpnRelayLimits) -> Self {
        Self {
            epoch: Instant::now(),
            gate: Arc::new(Mutex::new(VpnRelayGate::new(limits, Default::default()))),
        }
    }

    /// VPN packets this server's relay dropped, by reason.
    pub fn drops(&self) -> VpnDrops {
        self.gate.lock().drops()
    }

    /// Whether a relayed packet with this header and length goes on. Everything but a VPN-tagged
    /// datagram does, uncounted.
    pub(crate) fn admit(
        &self,
        (cmd_primary, cmd_aux): (u8, u8),
        sender: u64,
        len: usize,
        policy: Option<&PathPolicy>,
    ) -> Result<(), VpnDrop> {
        let tagged_vpn = cmd_primary == primary::UDP && cmd_aux == udp::VPN;
        let now = self.epoch.elapsed();
        self.gate
            .lock()
            .admit(tagged_vpn, server_relays_vpn(policy), sender, len, now)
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
