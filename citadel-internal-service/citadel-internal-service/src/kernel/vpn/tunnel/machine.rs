//! The machine a tunnel runs on, as the agent reads it: its networks, its clock, and where the
//! person or whoever runs it is told.

use citadel_internal_service_types::vpn::VpnStopReason;
use citadel_sdk::vpn::citadel_vpn::{IfAddr, IpNet};
use futures::future::BoxFuture;
use std::net::IpAddr;
use std::sync::Arc;

use tokio::sync::watch;

use super::paths::Paths;
use super::ports::Surroundings;
use crate::kernel::vpn::my_records::MyRecords;
use crate::kernel::vpn::protection::Protection;
use crate::kernel::vpn::store::Known;

/// The addresses the plans let out beside the tunnel, renewed as they are found.
pub(crate) type Carriers = Arc<parking_lot::Mutex<Vec<IpAddr>>>;

/// The machine the agent runs on.
pub(crate) struct Machine {
    /// The agent's own servers and relays, resolved when the tunnel started.
    pub(crate) carriers: Carriers,
    pub(crate) protection: Protection,
    pub(crate) paths: Box<dyn Paths>,
    /// Raises the native notice of a VPN that ended unasked.
    pub(crate) tell: Box<dyn Fn(VpnStopReason) + Send>,
    /// Saves an end the helper told of: whether the helper may forget it.
    pub(crate) save_end: Box<dyn Fn(Known) -> BoxFuture<'static, bool> + Send>,
    /// What the account lets servers keep of it.
    pub(crate) records: watch::Receiver<MyRecords>,
}

/// The networks `addresses` are on: each non-loopback address's network. An address whose prefix
/// is longer than its family allows is said and left out: it is on no network to compare.
pub(crate) fn networks_of(addresses: &[(IpAddr, u8)]) -> Vec<IpNet> {
    addresses
        .iter()
        .filter(|(addr, _)| !addr.is_loopback())
        .filter_map(|&(addr, prefix)| match IfAddr::new(addr, prefix) {
            Ok(on) => Some(on.network()),
            Err(why) => {
                log::warn!(target: "citadel", "[VPN] the machine reports {addr}/{prefix}: {why}");
                None
            }
        })
        .collect()
}

impl Surroundings for Machine {
    fn protection(&self) -> &Protection {
        &self.protection
    }

    fn exposed(&self, why: VpnStopReason) {
        (self.tell)(why)
    }

    fn save_end(&self, end: Known) -> BoxFuture<'static, bool> {
        (self.save_end)(end)
    }

    fn local_networks(&self) -> Vec<IpNet> {
        let addresses = match if_addrs::get_if_addrs() {
            Ok(interfaces) => interfaces,
            Err(why) => {
                // Nothing to compare is no overlap found, never a refusal: say so.
                log::warn!(target: "citadel", "[VPN] the machine's addresses are unreadable: {why}");
                return Vec::new();
            }
        };
        let pairs: Vec<(IpAddr, u8)> = addresses
            .iter()
            .map(|interface| match &interface.addr {
                if_addrs::IfAddr::V4(v4) => (IpAddr::V4(v4.ip), v4.prefixlen),
                if_addrs::IfAddr::V6(v6) => (IpAddr::V6(v6.ip), v6.prefixlen),
            })
            .collect();
        networks_of(&pairs)
    }

    fn carriers(&self) -> Vec<IpAddr> {
        self.carriers.lock().clone()
    }

    fn now_ms(&self) -> u64 {
        unix_ms()
    }

    fn records(&self) -> watch::Receiver<MyRecords> {
        self.records.clone()
    }

    fn paths(&self) -> &dyn Paths {
        self.paths.as_ref()
    }
}

/// The clock's reading, in Unix milliseconds.
pub(crate) fn unix_ms() -> u64 {
    crate::rt::system_now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|since| since.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_address_gives_its_network_and_loopback_none() {
        let nets = networks_of(&[
            ("192.168.1.37".parse().unwrap(), 24),
            ("127.0.0.1".parse().unwrap(), 8),
            ("fd00::1234".parse().unwrap(), 64),
        ]);
        assert_eq!(
            nets,
            vec![
                IpNet::new("192.168.1.0".parse().unwrap(), 24).unwrap(),
                IpNet::new("fd00::".parse().unwrap(), 64).unwrap(),
            ]
        );
    }
}
