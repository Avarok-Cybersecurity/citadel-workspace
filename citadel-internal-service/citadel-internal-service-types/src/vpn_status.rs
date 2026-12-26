//! The tunnel's live state, as Settings → VPN shows it (docs/plans/vpn/10-ui-ux.md §10.4), and
//! why a VPN request failed.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Why the tunnel stopped by itself.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnStopReason {
    /// The server is no longer offered by its workspace, or its role went `off`.
    NoLongerOffered,
    /// This network blocks the kind of connection the VPN needs.
    NoDatagramPath,
    /// The path cannot carry a packet in four fragments.
    PathTooNarrow,
    /// The server refused: not for this account.
    NotForYou,
    /// Only a relay reaches the server, and the workspace's rules do not let a relay carry VPN.
    RelayRuleClosed,
    /// Even a direct path to the server carries no VPN: the workspace's server was built without it.
    ServerHasNoVpn,
    /// The node is not what its workspace's list said: another identity answered, or its own
    /// offer differs from the one the admin advertised (03 §3.4, checks 4 and 5).
    ServerChanged,
    /// The workspace stayed away longer than the kill switch may block: everything was put back,
    /// and the tunnel stays off until the person turns it on.
    WorkspaceAway,
    /// The session was back, and the server stayed out of reach for as long as the agent tries:
    /// it stays off as for `WorkspaceAway`.
    ExitUnreachable,
}

/// Why a tunnel that is retrying waits, beyond a lost connection.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnRetryReason {
    /// The relay that reaches the server right now may not carry VPN traffic; the route is being
    /// made again.
    RelayMayNotCarry,
    /// The exit could not ask its workspace server whether this account may use it; asked again.
    CouldNotCheck,
    /// The member relaying to the server has turned VPN relay off; it waits for them to turn it
    /// on, or for a route that carries VPN.
    VolunteerNotRelaying,
    /// The agent is signing the account in to its workspace server again; the tunnel opens once
    /// it is back, and spends no tries meanwhile.
    ServerAway,
}

/// One pill, one sentence, one action.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnState {
    Off,
    /// The helper waits for the person's approval in the system's settings.
    WaitingForPermission,
    Connecting,
    Connected,
    /// The connection heals; traffic waits.
    Reconnecting {
        attempt: u32,
        /// The delay until the next try, from when this was sent (as
        /// `SupervisorNotification.next_retry_ms`).
        next_try_ms: u32,
        /// Why, when it is more than a lost connection; absent from an older agent.
        #[serde(default)]
        #[cfg_attr(feature = "typescript", ts(optional = nullable))]
        because: Option<VpnRetryReason>,
    },
    /// The server in use stopped; trying the next.
    ChangingServer {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        next: u64,
    },
    /// Internet is blocked until the VPN reconnects (the kill switch).
    Blocked,
    /// VPN and blocking are paused until this Unix time in milliseconds.
    Paused {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        until_ms: u64,
    },
    Stopped(VpnStopReason),
    /// Over the server's limit.
    Limited,
    /// The network needs a sign-in page first.
    NetworkNeedsSignIn,
    /// The granted addresses overlap the local network; nothing was changed. Continue or cancel.
    AddressOverlap,
}

/// The tunnel now.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct VpnStatus {
    pub state: VpnState,
    /// The server in use.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub server: Option<u64>,
    /// The relay in use, when the route has one.
    #[cfg_attr(feature = "typescript", ts(type = "bigint | null"))]
    pub relay: Option<u64>,
    /// Round trip to the first hop, when measured. Never a guess.
    pub rtt_ms: Option<u32>,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub sent_bps: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub received_bps: u64,
    /// The resolvers the server granted.
    #[cfg_attr(feature = "typescript", ts(type = "Array<string>"))]
    pub resolvers: Vec<IpAddr>,
}

/// Why `GetVpnSettings` or `SetVpnSettings` failed.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnFailureReason {
    /// The request named a session this window is not attached to.
    NotYourSession,
    /// The agent could not read or store the settings; nothing changed.
    Unavailable,
    /// This agent was built without VPN.
    NotBuilt,
    NoDevice,
    NeedsHelper,
    /// The chosen server is not offered to this account.
    NotOffered,
    /// A person chosen without this account's consent to them, or a workspace without its.
    NoConsent,
    /// A network in `OnlyNetworks` is not `addr/prefix` with the host bits zero.
    BadNetwork,
    /// The updated terms are not accepted.
    TermsNotAccepted,
    /// On through another account on this agent.
    OnElsewhere {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// Another account's agent on this computer holds the helper.
    HelperInUse,
    /// The helper refuses a new tunnel until it has undone the last one.
    HelperRecoveryFailed {
        at: crate::vpn::VpnStuck,
    },
    /// An administrator's permission was asked for and not given. Nothing changed.
    HelperNotAllowed,
    /// Linux: this kernel cannot keep the agent's own connections outside a tunnel. The version
    /// it runs; nothing was changed.
    LinuxTooOld {
        major: u16,
        minor: u16,
    },
    /// Linux: this agent is not the one the package installs.
    NeedsPackage,
}
