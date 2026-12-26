//! VPN on this agent (docs/plans/vpn/): what each account chose and agreed to, kept under the
//! agent's reserved keys, and what this agent can do. Compiled only with the `vpn` feature.

pub(crate) mod act;
pub(crate) mod advertised;
pub(crate) mod advertised_watch;
#[cfg(unix)]
mod carriers;
pub(crate) mod consents;
pub(crate) mod drive;
pub(crate) mod helper_approval;
#[cfg(unix)]
pub(crate) mod own_connections;
pub(crate) mod respond;
pub(crate) mod start;
pub(crate) mod startup;
pub(crate) mod store;
pub(crate) mod support;
pub(crate) mod tap_udp;
pub(crate) mod taps;
pub(crate) mod tunnel;
pub(crate) mod unattended;
pub(crate) mod usable;

/// With the kill switch on, how long the internet stays blocked after Citadel itself stops,
/// before the helper restores it (12 §12.3; the owner's ten minutes). Sent with every tunnel and
/// shown on the page from `VpnView::kill_switch_hold_secs`.
pub(crate) const KILL_SWITCH_HOLD_SECS: u32 = 10 * 60;
const _: () = assert!(KILL_SWITCH_HOLD_SECS <= citadel_vpn_helper_client::wire::MAX_HOLD_SECS);
