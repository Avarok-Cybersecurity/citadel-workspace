//! Volunteer Mode: this account's choice, on this agent, to forward encrypted traffic for peers
//! who cannot reach each other directly, and its consent to be carried by such a volunteer.
//!
//! Stored by the agent under its reserved `agent:` LocalDB keys, so volunteering goes on while
//! no window is open; only `GetVolunteerSettings` and `SetVolunteerSettings`, from a window
//! attached to the session, reach them.

use citadel_types::proto::volunteer::{VolunteerLimits, VpnRelayLimits};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Whether this account forwards for its peers, and within what.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VolunteerMode {
    pub enabled: bool,
    /// What this account gives, resource by resource, in all and to any one peer. Checked by the
    /// agent against the core's bounds; a window cannot store limits the core would refuse.
    pub limits: VolunteerLimits,
    /// Forward call audio and video too, which uses more bandwidth.
    pub help_with_calls: bool,
    /// Also forward VPN traffic for members of this workspace (docs/plans/vpn/08 §8.2). Only
    /// while `enabled`. A record from before this field reads as off.
    #[serde(default)]
    pub vpn_relay: bool,
    /// The VPN class's own pair, in all and for any one person; each `Unlimited` or a value,
    /// never missing (08 §8.4). A record from before this field reads as unlimited, the owner's
    /// default.
    #[serde(default)]
    pub vpn_limits: VpnRelayLimits,
}

impl VolunteerMode {
    /// Opt-in: an account that never chose volunteers for nobody.
    pub const OFF: Self = Self {
        enabled: false,
        limits: VolunteerLimits::DEFAULTS,
        help_with_calls: false,
        vpn_relay: false,
        vpn_limits: VpnRelayLimits::UNLIMITED,
    };
}

/// This account's consent to its traffic being carried by a volunteer.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum PeerRelayConsent {
    /// A workspace member both ends reach directly may carry it.
    Workspace,
    Never,
}

/// Everything this account chose about volunteer relaying on this agent.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VolunteerSettings {
    pub mode: VolunteerMode,
    pub relay_use: PeerRelayConsent,
}

impl VolunteerSettings {
    /// What an account that never chose has: not volunteering (opt-in), and carried by
    /// workspace members when nothing better works (V1, disclosed on the path chip).
    pub const UNCHOSEN: Self = Self {
        mode: VolunteerMode::OFF,
        relay_use: PeerRelayConsent::Workspace,
    };
}

/// The answer to `GetVolunteerSettings` and `SetVolunteerSettings`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VolunteerSettingsInfo {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub settings: VolunteerSettings,
    /// Whether this agent can forward for peers at all; when not, the toggle is shown disabled.
    pub can_volunteer: bool,
    /// Whether this agent's forwarding stops while its tab is in the background: an in-page
    /// agent's, which the browser throttles there. Absent from agents that predate it.
    #[serde(default)]
    pub pauses_in_background: bool,
    /// The limits "Reset to defaults" restores: the core's documented preset.
    pub defaults: VolunteerLimits,
    /// The most each limit may be; a window bounds its inputs by these, the agent enforces them.
    pub maxima: VolunteerLimits,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VolunteerSettingsFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub message: String,
}

/// Why this volunteer stopped forwarding for a pair.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VolunteerStopReason {
    /// One of the peers ended the connection or moved to a better path.
    PeerDone,
    /// Nothing crossed it for a while.
    Idle,
    /// You turned Volunteer Mode off.
    YouStopped,
    /// Your connection to one of the peers was lost.
    LinkLost,
    /// It was closed for any other reason.
    Other,
}

/// One change in what this volunteer forwards. The peers are named by CID; the app names them.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VolunteerTunnelEvent {
    Started {
        #[cfg_attr(feature = "typescript", ts(type = "[bigint, bigint]"))]
        between: [u64; 2],
    },
    Stopped {
        #[cfg_attr(feature = "typescript", ts(type = "[bigint, bigint]"))]
        between: [u64; 2],
        reason: VolunteerStopReason,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        bytes: u64,
        seconds: u32,
    },
}

/// A tunnel through this volunteer opened or closed. `cid` is the volunteering session, so the
/// app routes it by `cid`; `request_id` is always `None`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VolunteerTunnelNotification {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
    pub event: VolunteerTunnelEvent,
}
