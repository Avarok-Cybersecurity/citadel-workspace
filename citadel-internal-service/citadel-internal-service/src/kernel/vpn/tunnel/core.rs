//! The tunnel's decisions (docs/plans/vpn/06 §6.7, 10 §10.4, 12 §12.2), pure: each event in,
//! the commands for the shell out. The shell owns the helper, the device and the pipelines; this
//! owns what happens next and what the page is told.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnState, VpnStopReason};
pub(crate) use citadel_sdk::types::proto::vpn::VpnPathRefusal;
use citadel_sdk::vpn::citadel_vpn::{
    ClientChoices, CloseReason, Grant, IpNet, Plan, PlanBuildError, RefuseReason, Want,
};

pub(super) use super::core_away::Recovery;
pub(crate) use super::core_away::TurnedOnBy;

/// The longest pause the agent grants, whatever the page asks: the page offers five minutes.
pub(crate) const MAX_PAUSE_SECS: u32 = 5 * 60;
/// The waits before each new attempt after the tunnel was lost; past the last the agent stops
/// trying, and the kill switch decides between Blocked and Off.
pub(crate) const REOPEN_DELAYS_MS: [u32; 5] = [1_000, 2_000, 4_000, 8_000, 16_000];
/// How often a blocked tunnel looks for its server again: the internet stays blocked no longer
/// than this after everything it needs is back.
pub(crate) const LOOK_EVERY_MS: u32 = REOPEN_DELAYS_MS[REOPEN_DELAYS_MS.len() - 1];
/// The attempt of an opening that looks for a blocked tunnel's server.
pub(super) const LOOK: u32 = REOPEN_DELAYS_MS.len() as u32 + 1;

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
    /// The running tunnel stopped carrying packets: with the kill switch on, blocking starts here.
    StoppedCarrying {
        now_ms: u64,
    },
    RetryDue,
    /// Time to see whether a blocked tunnel's server answers again.
    LookDue,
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
    SessionAway {
        now_ms: u64,
    },
    /// The agent signed the account in again.
    SessionBack {
        now_ms: u64,
    },
    /// [`Command::LimitAt`]'s time has come.
    AwayTooLong,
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
    /// Report [`Event::AwayTooLong`] at this time.
    LimitAt {
        ms: u64,
    },
    /// Logged for whoever runs a machine no person watches: the VPN is off and traffic goes out
    /// without it, or it is back.
    Unprotected,
    ProtectedAgain,
    /// A person's kill switch let go at the limit, for this reason: they may not be looking.
    BlockingEnded(VpnStopReason),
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
    /// Off since the block ran out, on a machine whose configuration turns it on again as the
    /// session returns.
    OffUntilBack {
        server: u64,
    },
}

/// One account's tunnel.
#[derive(Debug)]
pub(crate) struct Tunnel {
    pub(super) phase: Phase,
    pub(super) want: Want,
    pub(super) choices: ClientChoices,
    pub(super) block_when_dropped: bool,
    pub(super) turned_on_by: TurnedOnBy,
    /// The networks this machine was on at the last grant, for a grant that changes.
    pub(super) local: Vec<IpNet>,
    /// The outage the tunnel is recovering from, until it carries packets again: a second outage
    /// before that does not start another full wait.
    pub(super) recovering: Option<Recovery>,
    /// When the tunnel stopped carrying packets, until it carries them again or is over.
    pub(super) down_since_ms: Option<u64>,
}

impl Tunnel {
    pub(crate) fn new(
        want: Want,
        choices: ClientChoices,
        block_when_dropped: bool,
        turned_on_by: TurnedOnBy,
    ) -> Self {
        Self {
            phase: Phase::Off,
            want,
            choices,
            block_when_dropped,
            turned_on_by,
            local: Vec::new(),
            recovering: None,
            down_since_ms: None,
        }
    }

    pub(crate) fn state(&self) -> VpnState {
        match &self.phase {
            Phase::Off => VpnState::Off,
            Phase::Opening { attempt: LOOK, .. } => VpnState::Blocked,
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
            Phase::OffUntilBack { .. } => VpnState::Stopped(VpnStopReason::WorkspaceAway),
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
            Phase::Off | Phase::Limited | Phase::Stopped(_) | Phase::OffUntilBack { .. } => None,
        }
    }
}

#[cfg(test)]
#[path = "core_tests.rs"]
mod tests;
