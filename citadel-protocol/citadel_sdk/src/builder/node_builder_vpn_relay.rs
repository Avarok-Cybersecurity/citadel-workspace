//! The server relay's VPN limits (docs/plans/vpn/08-relay-and-paths.md §8.4), and the handle the
//! workspace admin's "Allow VPN through Citadel relays" is set through (decision 8). Whether the
//! relay carries VPN at all is the path policy's `Vpn` class on `ServerRelay` with that choice
//! applied; the limits bound it once it does. Without the call they are unlimited, the owner's
//! default.

use super::NodeBuilder;
use crate::prelude::{PlatformOps, Ratchet, ServerVpnRelay};
use citadel_types::proto::volunteer::{VpnRelayLimits, VpnRelayLimitsError};

impl<R: Ratchet, T: PlatformOps> NodeBuilder<R, T> {
    /// The most VPN traffic this server relays between its clients, in all and for any one
    /// client. A server setting; refused if the limits do not pass [`VpnRelayLimits::check`].
    pub fn with_vpn_relay_limits(
        &mut self,
        limits: VpnRelayLimits,
    ) -> Result<&mut Self, VpnRelayLimitsError> {
        limits.check()?;
        self.vpn_relay().set_limits(limits);
        Ok(self)
    }

    /// This server's VPN relay, shared by every session it will run: the application keeps it to
    /// apply the admin's choice (`ServerVpnRelay::allow_through_relays`) while the node runs.
    pub fn vpn_relay(&mut self) -> ServerVpnRelay {
        self.local_only_server_settings
            .get_or_insert_with(Default::default)
            .vpn_relay
            .clone()
    }
}
