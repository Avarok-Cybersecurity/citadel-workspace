//! The server relay's VPN limits (docs/plans/vpn/08-relay-and-paths.md §8.4). Whether the relay
//! carries VPN at all is the path policy's `Vpn` class on `ServerRelay`; these bound it once it
//! does. Without the call they are unlimited, the owner's default.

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
        let mut server_only_settings = self.local_only_server_settings.clone().unwrap_or_default();
        server_only_settings.vpn_relay = ServerVpnRelay::new(limits);
        self.local_only_server_settings = Some(server_only_settings);
        Ok(self)
    }
}
