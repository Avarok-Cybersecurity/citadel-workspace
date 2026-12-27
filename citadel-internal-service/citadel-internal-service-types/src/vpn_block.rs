//! The kill switch's block as a page without a signed-in account may see and end it: no account
//! and no server is named in any of it.

use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;
use uuid::Uuid;

/// The answer to `GetVpnBlock` and `EndVpnBlock`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnBlock {
    /// Always 0: the block is the computer's, and no account is named.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    /// The kill switch blocks this computer's internet now.
    pub blocked: bool,
    /// Whether any workspace answered since the block began; absent before the first try is over
    /// and while nothing is blocked.
    pub workspace_answered: Option<bool>,
    /// When the block ends by itself, in Unix milliseconds; absent when it does not.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub ends_utc_ms: Option<u64>,
    /// As in `VpnView`: what turns the VPN off without a page; absent where there is no command.
    #[serde(default)]
    pub turn_off_command: Option<String>,
    /// The VPN was turned off and that is on no disk: it may be on again once the agent restarts.
    #[serde(default)]
    pub may_come_back: bool,
}

/// `GetVpnBlock` or `EndVpnBlock` was not done. A refused `EndVpnBlock` leaves the block on.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnBlockFailure {
    /// Always 0: the block is the computer's, and no account is named.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub reason: VpnBlockFailureReason,
    /// As in `VpnView`: what turns the VPN off without a page; absent where there is no command.
    #[serde(default)]
    pub turn_off_command: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnBlockFailureReason {
    /// This agent was built without VPN.
    NotBuilt,
    /// No helper answered, as on a computer that has none: nothing is known of a block.
    HelperNotAnswering,
    /// An account signed in on this agent has the block: its own window turns the VPN off.
    InUseHere,
    /// This agent does not check which of the computer's users a connection is from, so it ends no
    /// block for one: the person turns the VPN off outside the page.
    UserNotChecked,
}
