//! Delivery of VPN-tagged datagrams to the connection's VPN receiver (`peer::vpn_datagrams`).
//! Without the `vpn` feature nothing takes them: the datagram is dropped, the `off` role.

use super::includes::*;

impl<R: Ratchet> StateContainerInner<R> {
    /// Hands one opened VPN datagram to `target_cid`'s VPN receiver. False, and dropped, when
    /// nothing takes it; the connection itself is never ended for it.
    #[cfg(feature = "vpn")]
    pub fn forward_vpn_to_unordered_channel(&self, target_cid: u64, data: SecBuffer) -> bool {
        self.active_virtual_connections
            .get(&target_cid)
            .and_then(|vconn| vconn.endpoint_container.as_ref())
            .and_then(|endpoint| endpoint.to_unordered_local_channel.as_ref())
            .is_some_and(|channel| channel.to_vpn.unbounded_send(data).is_ok())
    }

    #[cfg(not(feature = "vpn"))]
    pub fn forward_vpn_to_unordered_channel(&self, _target_cid: u64, _data: SecBuffer) -> bool {
        false
    }
}
