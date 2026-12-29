//! What becomes of Citadel's own traffic while the VPN is on, as the page says it beside the VPN's
//! switches (docs/plans/vpn/06-client-os.md §6.4).

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnOwnTraffic {
    /// This system can hold Citadel's own connections to the tunnel. Where it cannot, the choice
    /// is not offered, and an app's sessions to other servers are refused while the VPN is on.
    pub can_include: bool,
    /// Why people the account is connected to directly may see this computer's address; `None`
    /// when they do not, or when this system cannot say.
    pub address_seen: Option<VpnAddressSeen>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnAddressSeen {
    /// Citadel's own traffic goes past the VPN.
    CitadelIsOutside,
    /// The VPN is for chosen networks only.
    OnlySomeNetworks,
    /// The workspace's server was asked to keep the address to itself, and has not answered yet.
    NotYetAnswered,
    /// The workspace's server cannot be asked that: it tells other members the address.
    OlderWorkspace,
}
