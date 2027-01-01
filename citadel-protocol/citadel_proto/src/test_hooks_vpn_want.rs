//! Test-only stand-in for a connection VPN can be wanted on (see `test_hooks`): its path cell alone.

use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::vpn_want::VpnWant;
use std::sync::Arc;

pub struct WantedConnection(P2pPathCell);

impl WantedConnection {
    pub fn on_the_server_relay() -> Self {
        Self(P2pPathCell::server_relayed())
    }

    /// A want on it, as its datagram channel's sender makes one.
    pub fn want(&self) -> VpnWant {
        let read = self.0.clone();
        VpnWant::new(Some(self.0.clone()), Arc::new(move || read.vpn_refusal()))
    }

    pub fn is_wanted(&self) -> bool {
        self.0.move_slot().vpn_wants().wanted()
    }
}
