//! The workspace admin's "Allow VPN through Citadel relays" (decision 8), the handle it is set
//! through while the node runs, and the count of what the server's relay dropped for being
//! VPN-tagged: the relay forwards none (`ServerRelayVpnDrops`), so it has no limits to set.

use super::NodeBuilder;
use crate::prelude::{PlatformOps, Ratchet, ServerRelayVpnDrops, ServerVpnPolicy};

impl<R: Ratchet, T: PlatformOps> NodeBuilder<R, T> {
    /// This server's VPN switch, shared by every session it will run: the application keeps it to
    /// apply the admin's choice (`ServerVpnPolicy::allow_through_relays`) while the node runs. It
    /// shapes only the path policy clients are sent.
    pub fn vpn_policy(&mut self) -> ServerVpnPolicy {
        self.local_only_server_settings
            .get_or_insert_with(Default::default)
            .vpn_policy
            .clone()
    }

    /// What this server's relay dropped for being VPN-tagged, shared by every session it will run.
    pub fn vpn_relay_drops(&mut self) -> ServerRelayVpnDrops {
        self.local_only_server_settings
            .get_or_insert_with(Default::default)
            .vpn_relay_drops
            .clone()
    }
}
