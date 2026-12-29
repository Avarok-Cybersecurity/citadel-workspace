//! What a window asks the agent to do about VPN beyond saving settings (`VpnAct`), and which
//! address families a tunnel carries (docs/plans/vpn/02 §2.5, 03 §3.7, 10 §10.4, 18).

use crate::vpn::VpnRecords;
use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// One action, answered with the same `VpnView` as `GetVpnSettings`, or `VpnSettingsFailure`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnAction {
    /// Pause VPN and its blocking for this long; the agent caps it (the page sends 300).
    Pause {
        seconds: u32,
    },
    Resume,
    /// The granted addresses overlap the local network: go ahead anyway, for this attempt only.
    ContinueDespiteOverlap,
    /// Whatever the helper needs next: install, approval in the system's settings, or an update.
    /// On macOS the menu-bar app does it, over the notice plane.
    PrepareHelper,
    /// Agree to use the servers of this session's workspace, as the agent pinned its identity.
    AgreeWorkspace,
    WithdrawWorkspace,
    /// Agree to use the server this person offers this account, as their row was shown: refused
    /// with `OfferChanged` when what they offer then differs.
    AgreePerson {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        identity: String,
        records: VpnRecords,
    },
    WithdrawPerson {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// A workspace server added since this account agreed may now be picked automatically.
    AcknowledgeNewServer {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
}

/// Which address families a tunnel carries (18-ipv6.md): both by default; with a server that
/// has no IPv6, this device's IPv6 is refused locally while connected, never leaked.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnFamilies {
    Both,
    Ipv4WithIpv6Blocked,
}
