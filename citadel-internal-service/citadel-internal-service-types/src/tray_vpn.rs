//! The VPN switch outside the page: the menu-bar panel's, and the applications-menu entry on
//! Linux. Asked for on the notice plane, with the app's launch token, as `tray_network` is. The
//! agent picks the account and the server and words the state, so every such switch says the same.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// The answer to `NoticeVpn` and `NoticeSetVpn`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct TrayVpn {
    /// 0: the agent's, not one session's.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    /// Whether this agent has a VPN at all: without one, no switch is shown.
    pub available: bool,
    /// As the page's switch stands, or on while the computer is blocked: turned off, it lets go.
    pub on: bool,
    /// Whether a click can do anything.
    pub can_switch: bool,
    /// Turned on and not there yet: asked again in a moment, `line` may say more.
    pub connecting: bool,
    /// How it stands, in words.
    pub line: String,
    /// Whose VPN it is, where more than one account is signed in.
    pub account: Option<String>,
    /// Why the click this answers did nothing.
    pub refused: Option<String>,
    /// What helps, where a click on the switch does not.
    pub action: Option<TrayVpnAction>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum TrayVpnAction {
    /// Citadel, opened in the browser: the VPN's page says more.
    OpenWorkspaces,
    /// The system's permission for VPN support.
    AllowSupport,
}
