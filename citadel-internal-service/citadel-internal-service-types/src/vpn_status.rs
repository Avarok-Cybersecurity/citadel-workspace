//! The tunnel's live state, as Settings → VPN shows it (docs/plans/vpn/10-ui-ux.md §10.4), and
//! why a VPN request failed.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

use crate::vpn_live::VpnLive;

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
    /// The workspace is out of reach, on a computer whose agent turns its VPN on by itself:
    /// traffic goes out without the VPN until the workspace is back. Only without the kill switch.
    WorkspaceAway,
    /// A server answered for the workspace with another key than the account knows it by: the
    /// session was refused, and the tunnel stays off until the person turns it on. With the kill
    /// switch the internet stays blocked meanwhile.
    WorkspaceKeyChanged,
    /// Without the kill switch: the agent did not answer the helper for so long that the helper put
    /// everything back.
    AgentSilent,
    /// Nothing of the tunnel's or its block's is on this computer any more, and nobody told the
    /// agent who took it away: traffic goes out without the VPN until the person turns it on.
    NothingInForce,
    /// Turned on, and the server never answered: nothing was changed on this computer.
    CouldNotStart,
    /// The server's owner stopped it.
    ExitStopped,
    /// The helper refused the tunnel's plan.
    HelperRefused,
    /// What the server granted cannot be used on this computer.
    GrantUnusable,
    /// The server's own tunnel goes through this account: two that used each other would send
    /// traffic round.
    WouldLoop,
    /// The server would keep more of this account's connections than was agreed to.
    KeepsMoreRecords,
    /// The server cannot write the records of this account's connections, so it serves none that
    /// would be recorded. It is tried again until it can, or until the person changes something.
    CannotRecord,
    /// The workspace server is too old to confirm this account to the server it chose.
    WorkspaceTooOld,
    /// The server's agent is too old to be told that this account may use it.
    ServerTooOld,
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
    /// A server answers for the account's workspace and does not name the key it is known by: the
    /// tunnel opens once it does.
    ServerNotConfirmed,
    /// The key this account knows that server by could not be read on this device.
    ServerKeyUnreadable,
    /// The helper went away; the tunnel is made again once one answers.
    HelperLost,
}

/// Why turning the VPN off is not done yet.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum VpnTurnOffWait {
    /// The helper has not confirmed that it put everything back; it is asked again.
    HelperNotAnswering,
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
    /// Turned off by the person, and the helper has not put everything back yet: what blocked
    /// may still block. It is tried again until it is done.
    TurningOff {
        /// Absent on the first try.
        because: Option<VpnTurnOffWait>,
    },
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
    /// The path it takes and what crosses it; absent unless it is connected, and from an older
    /// agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub live: Option<VpnLive>,
    /// The resolvers the server granted.
    #[cfg_attr(feature = "typescript", ts(type = "Array<string>"))]
    pub resolvers: Vec<IpAddr>,
    /// Whether the kill switch blocks now, as the helper last confirmed. `None`: nobody
    /// confirmed either, or an older agent. The page claims protection from nothing else.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub blocking: Option<bool>,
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
    /// The person offers something else than the row that was agreed to showed.
    OfferChanged,
    /// A person chosen without this account's consent to them, or a workspace without its.
    NoConsent,
    /// Server `cid` would keep this account's connections for `days`, which it did not agree to.
    RecordsNotAgreed {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        days: u16,
    },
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
    /// The prompt for an administrator's permission was closed. Nothing changed.
    HelperPromptClosed,
    /// Linux: this computer has nothing to ask for an administrator's password with.
    HelperCannotAsk,
    /// Linux: this kernel cannot keep the agent's own connections outside a tunnel. The version
    /// it runs; nothing was changed.
    LinuxTooOld {
        major: u16,
        minor: u16,
    },
    /// Linux: this agent is not the one the package installs.
    NeedsPackage,
}
