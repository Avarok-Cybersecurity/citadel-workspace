//! VPN and the server's relay (docs/plans/vpn/08-relay-and-paths.md §8.1, decision 8), as two
//! separate things.
//!
//! - [`ServerVpnPolicy`] is the workspace admin's "Allow VPN through Citadel relays". It only
//!   shapes the path policy each client is sent (`PathPolicy::with_vpn_classes`): it opens TURN
//!   to VPN, and never the server's own relay, in any build. It is held here, shared by every
//!   session, so a change reaches the policy each client is sent at its next connect.
//! - [`ServerRelayVpnDrops`] is the server's relay itself: it drops every VPN-tagged packet it is
//!   asked to forward between two clients, on either port, and counts it. It takes no input.
//!
//! VPN between two clients through our infrastructure rides the datagram pair (the WebTransport
//! edge), refused by the sender per the policy's `Turn` rule (`pair_carries_vpn`). No client
//! sends a peer-addressed VPN datagram to the server in this release, so the drop is the whole of
//! the relay's part; an honest sender is what keeps VPN off our edge, a stated limit of the plan.

use crate::proto::packet::packet_flags::cmd::{aux::udp, primary};
use crate::proto::packet_processor::raw_primary_packet::ReceivePortType;
use citadel_types::proto::PathPolicy;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

/// A build without the `vpn` feature carries VPN on no path, and tells its clients so.
const BUILT: bool = cfg!(feature = "vpn");

/// The workspace admin's switch, as the policy clients are sent reads it. Starts off.
#[derive(Clone, Default)]
pub struct ServerVpnPolicy {
    through_relays: Arc<AtomicBool>,
}

impl ServerVpnPolicy {
    /// The workspace admin's switch: whether VPN may ride the TURN relays the workspace provides.
    pub fn allow_through_relays(&self, allowed: bool) {
        self.through_relays.store(allowed, Ordering::Release);
    }

    pub fn through_relays(&self) -> bool {
        self.through_relays.load(Ordering::Acquire)
    }

    /// `base`, the operator's policy, with the VPN class placed for this server.
    pub fn policy(&self, base: Option<&PathPolicy>) -> Option<PathPolicy> {
        base.map(|p| p.with_vpn_classes(self.through_relays(), BUILT))
    }
}

/// What the server's relay dropped for being VPN-tagged, since it started.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct VpnRelayDropped {
    pub packets: u64,
    pub bytes: u64,
}

/// The server's relay's VPN drop: every session holds a clone, so the counts are the server's.
#[derive(Clone, Default)]
pub struct ServerRelayVpnDrops {
    packets: Arc<AtomicU64>,
    bytes: Arc<AtomicU64>,
}

impl ServerRelayVpnDrops {
    /// The port the relay forwards a packet with this header and length on, having received it
    /// on `port`: none for a VPN-tagged one, on either port, which it counts; the same port for
    /// anything else, uncounted.
    pub(crate) fn forwards(
        &self,
        port: ReceivePortType,
        (cmd_primary, cmd_aux): (u8, u8),
        len: usize,
    ) -> Option<ReceivePortType> {
        let tagged_vpn = cmd_primary == primary::UDP && cmd_aux == udp::VPN;
        if !tagged_vpn {
            return Some(port);
        }
        let _ = self.packets.fetch_add(1, Ordering::Relaxed);
        let _ = self.bytes.fetch_add(len as u64, Ordering::Relaxed);
        None
    }

    pub fn dropped(&self) -> VpnRelayDropped {
        VpnRelayDropped {
            packets: self.packets.load(Ordering::Relaxed),
            bytes: self.bytes.load(Ordering::Relaxed),
        }
    }
}

#[cfg(test)]
#[path = "vpn_relay_tests.rs"]
mod tests;
