//! Who may see this computer's address, as a view of an account's VPN says it.

use citadel_internal_service_types::vpn::{
    VpnAddressSeen, VpnOwnTraffic, VpnSendThrough, VpnSettings,
};
use parking_lot::Mutex;
use std::collections::HashMap;

use super::own_egress::CAN_INCLUDE_CITADEL;

/// Whether each account's server said that it keeps the account's address to itself.
#[derive(Debug, Default)]
pub(crate) struct Wishes(Mutex<HashMap<u64, bool>>);

impl Wishes {
    pub(crate) fn now(&self, cid: u64) -> OwnTrafficNow {
        OwnTrafficNow {
            can_include: CAN_INCLUDE_CITADEL,
            kept: self.0.lock().get(&cid).copied(),
        }
    }

    /// What account `cid`'s server answered; `None` once nothing is asked of it. Whether that is
    /// news.
    pub(super) fn answered(&self, cid: u64, kept: Option<bool>) -> bool {
        let mut said = self.0.lock();
        match kept {
            Some(kept) => said.insert(cid, kept) != Some(kept),
            None => said.remove(&cid).is_some(),
        }
    }
}

/// What a view of an account's VPN is made from here.
#[derive(Debug, Clone, Copy)]
pub(crate) struct OwnTrafficNow {
    /// This system can hold Citadel's own connections to the tunnel.
    pub(crate) can_include: bool,
    /// Whether the account's server said that it keeps the address to itself.
    pub(crate) kept: Option<bool>,
}

impl OwnTrafficNow {
    /// macOS's routes take a direct connection into the tunnel or leave it out by its address, so
    /// there nothing is said of who sees what.
    pub(crate) fn view(self, settings: &VpnSettings) -> VpnOwnTraffic {
        VpnOwnTraffic {
            can_include: self.can_include,
            address_seen: seen(settings, self.kept).filter(|_| self.can_include),
        }
    }
}

/// Why people the account is connected to directly may see this computer's address with
/// `settings`, if they may.
fn seen(settings: &VpnSettings, kept: Option<bool>) -> Option<VpnAddressSeen> {
    if settings.include_citadel != Some(true) {
        return Some(VpnAddressSeen::CitadelIsOutside);
    }
    if settings.send_through != VpnSendThrough::All {
        return Some(VpnAddressSeen::OnlySomeNetworks);
    }
    match kept.filter(|_| settings.enabled) {
        None if settings.enabled => Some(VpnAddressSeen::NotYetAnswered),
        Some(false) => Some(VpnAddressSeen::OlderWorkspace),
        None | Some(true) => None,
    }
}

#[cfg(test)]
#[path = "address_seen_tests.rs"]
mod tests;
