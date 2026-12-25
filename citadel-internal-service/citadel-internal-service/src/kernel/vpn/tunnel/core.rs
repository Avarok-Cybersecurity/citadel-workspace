//! The tunnel's decisions (docs/plans/vpn/06 §6.7, 10 §10.4, 12 §12.2), pure: each event in,
//! the commands for the shell out. The shell owns the helper, the device and the pipelines; this
//! owns what happens next and what the page is told.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnState, VpnStopReason};
pub(crate) use citadel_sdk::types::proto::vpn::VpnPathRefusal;
use citadel_sdk::vpn::citadel_vpn::{
    ClientChoices, CloseReason, Grant, IpNet, Plan, PlanBuildError, RefuseReason, Want,
};

/// The longest pause the agent grants, whatever the page asks: the page offers five minutes.
pub(crate) const MAX_PAUSE_SECS: u32 = 5 * 60;
/// The waits before each new attempt after the tunnel was lost; past the last the agent stops
/// trying, and the kill switch decides between Blocked and Off.
pub(crate) const REOPEN_DELAYS_MS: [u32; 5] = [1_000, 2_000, 4_000, 8_000, 16_000];

/// How the read pipeline ended, as far as the decisions go.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Ending {
    Refused(RefuseReason),
    Closed(CloseReason),
    GrantChanged(Grant),
    PathTooNarrow,
    /// The only path to the server may not carry VPN traffic: final for that path.
    PathRefused(VpnPathRefusal),
    /// The device or the connection went away, or I/O failed: worth another attempt.
    Lost,
    /// Worth another attempt, for a reason the person is told while it waits.
    Retry(VpnRetryReason),
    /// The server's listed entry does not hold: it is not used.
    Unusable(VpnStopReason),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Event {
    TurnOn {
        server: u64,
    },
    TurnOff,
    /// The exit granted; `local` is the networks this machine is on now.
    Granted {
        grant: Grant,
        local: Vec<IpNet>,
    },
    Applied,
    ApplyFailed,
    Ended(Ending),
    RetryDue,
    /// "Continue" on the overlap notice.
    Continue,
    Pause {
        seconds: u32,
        now_ms: u64,
    },
    /// The pause ran out, or "Resume now".
    Resume,
    /// The account's session to its workspace server ended and the agent is signing it in again:
    /// the connection to the server went with it.
    SessionAway,
    /// The agent signed the account in again.
    SessionBack,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Command {
    /// Ask `server` for `want` on its connection's VPN datagrams.
    Open {
        server: u64,
        want: Want,
    },
    /// Hand the plan to the helper.
    Apply(Plan),
    /// Carry packets between the adopted device and the connection.
    Read,
    /// End the pipelines and have the helper put everything back.
    Stop,
    /// End the pipelines and leave the helper's blocking rules in place (the kill switch).
    Hold,
    RetryIn {
        ms: u32,
    },
    ResumeAt {
        ms: u64,
    },
    /// Something the shell logs: nothing was changed.
    NotPlanned(PlanBuildError),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Phase {
    Off,
    Opening {
        server: u64,
        attempt: u32,
    },
    Overlap {
        server: u64,
        grant: Grant,
    },
    Applying {
        server: u64,
    },
    Connected {
        server: u64,
    },
    Waiting {
        server: u64,
        attempt: u32,
        next_ms: u32,
        because: Option<VpnRetryReason>,
    },
    Blocked {
        server: u64,
    },
    Paused {
        server: u64,
        until_ms: u64,
    },
    Limited,
    Stopped(VpnStopReason),
}

/// One account's tunnel.
#[derive(Debug)]
pub(crate) struct Tunnel {
    pub(super) phase: Phase,
    pub(super) want: Want,
    pub(super) choices: ClientChoices,
    pub(super) block_when_dropped: bool,
    /// The networks this machine was on at the last grant, for a grant that changes.
    pub(super) local: Vec<IpNet>,
}

impl Tunnel {
    pub(crate) fn new(want: Want, choices: ClientChoices, block_when_dropped: bool) -> Self {
        Self {
            phase: Phase::Off,
            want,
            choices,
            block_when_dropped,
            local: Vec::new(),
        }
    }

    pub(crate) fn state(&self) -> VpnState {
        match &self.phase {
            Phase::Off => VpnState::Off,
            Phase::Opening { .. } | Phase::Applying { .. } => VpnState::Connecting,
            Phase::Overlap { .. } => VpnState::AddressOverlap,
            Phase::Connected { .. } => VpnState::Connected,
            Phase::Waiting {
                attempt,
                next_ms,
                because,
                ..
            } => VpnState::Reconnecting {
                attempt: *attempt,
                next_try_ms: *next_ms,
                because: *because,
            },
            Phase::Blocked { .. } => VpnState::Blocked,
            Phase::Paused { until_ms, .. } => VpnState::Paused {
                until_ms: *until_ms,
            },
            Phase::Limited => VpnState::Limited,
            Phase::Stopped(reason) => VpnState::Stopped(*reason),
        }
    }

    /// The server the tunnel is for, while it is for one.
    pub(crate) fn server(&self) -> Option<u64> {
        match self.phase {
            Phase::Opening { server, .. }
            | Phase::Overlap { server, .. }
            | Phase::Applying { server }
            | Phase::Connected { server }
            | Phase::Waiting { server, .. }
            | Phase::Blocked { server }
            | Phase::Paused { server, .. } => Some(server),
            Phase::Off | Phase::Limited | Phase::Stopped(_) => None,
        }
    }
}

#[cfg(test)]
#[path = "core_tests.rs"]
mod tests;
