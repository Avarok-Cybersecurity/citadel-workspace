//! The tunnel's decisions (docs/plans/vpn/06 §6.7, 10 §10.4, 12 §12.2, 24), pure: each event in,
//! the commands for the shell out. The shell owns the helper, the device and the pipelines; this
//! owns what happens next and what the page is told.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnState, VpnStopReason};
pub(crate) use citadel_sdk::types::proto::vpn::VpnPathRefusal;
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, Grant, IpNet, Plan, Want};

pub(crate) use super::core_away::TurnedOnBy;
pub(crate) use super::core_events::{
    ApplyFailed, Asked, Because, Command, Ending, Event, KeyDoubt,
};
pub(crate) use super::core_rules::InForce;
use super::core_rules::Rules;

/// The longest pause the agent grants, whatever the page asks: the page offers five minutes.
pub(crate) const MAX_PAUSE_SECS: u32 = 5 * 60;
/// The waits before each new attempt after the tunnel was lost; the last one repeats. A tunnel
/// still down after all of them is said to be blocked, where the kill switch blocks.
pub(crate) const REOPEN_DELAYS_MS: [u32; 5] = [1_000, 2_000, 4_000, 8_000, 16_000];
pub(super) const TRIES: u32 = REOPEN_DELAYS_MS.len() as u32;

/// The wait before try `n` (from 0).
pub(super) fn delay_ms(n: u32) -> u32 {
    let last = REOPEN_DELAYS_MS[REOPEN_DELAYS_MS.len() - 1];
    REOPEN_DELAYS_MS.get(n as usize).copied().unwrap_or(last)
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
        /// Whether the connection's path carries packets: one that is changing carries none.
        carries: bool,
    },
    Waiting {
        server: u64,
        attempt: u32,
        next_ms: u32,
        because: Option<VpnRetryReason>,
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
    /// When the tunnel stopped carrying packets, until it carries them again or is over.
    pub(super) down_since_ms: Option<u64>,
    /// Since when the workspace has been away: what the helper counts the block's time from.
    pub(super) away_since_ms: Option<u64>,
    /// When the helper ends the block by itself, as it last said.
    pub(super) ends_ms: Option<u64>,
    pub(super) session_up: bool,
    /// Why the workspace server that answers meanwhile is not taken for it.
    pub(super) doubt: Option<KeyDoubt>,
    /// Traffic of a machine nobody watches goes out without the VPN, and its log said so.
    pub(super) unprotected: bool,
    /// The plan last handed over, to block with once a pause is over.
    pub(super) plan: Option<Plan>,
    /// What of it the helper has in force.
    pub(super) rules: Rules,
}

impl Tunnel {
    /// Of a session that is up, with nothing on the machine yet.
    pub(crate) fn new(asked: Asked, turned_on_by: TurnedOnBy) -> Self {
        Self {
            phase: Phase::Off,
            want: asked.want,
            choices: asked.choices,
            block_when_dropped: asked.block_when_dropped,
            turned_on_by,
            local: Vec::new(),
            down_since_ms: None,
            away_since_ms: None,
            ends_ms: None,
            session_up: true,
            doubt: None,
            unprotected: false,
            plan: None,
            rules: Rules::new(turned_on_by),
        }
    }

    pub(crate) fn state(&self) -> VpnState {
        match &self.phase {
            Phase::Off | Phase::Paused { .. } if self.is_undoing() => self.turning_off(),
            Phase::Off => VpnState::Off,
            Phase::Opening { attempt, .. } if self.says_blocked(*attempt) => VpnState::Blocked,
            Phase::Opening { .. } | Phase::Applying { .. } => VpnState::Connecting,
            Phase::Overlap { .. } => VpnState::AddressOverlap,
            Phase::Connected { carries: true, .. } => VpnState::Connected,
            // The first try is the connection's own: it is making a path.
            Phase::Connected { carries: false, .. } => VpnState::Reconnecting {
                attempt: 1,
                next_try_ms: 0,
                because: None,
            },
            Phase::Waiting { attempt, .. } if self.says_blocked(*attempt) => VpnState::Blocked,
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
            Phase::Paused { until_ms, .. } => VpnState::Paused {
                until_ms: *until_ms,
            },
            Phase::Limited => VpnState::Limited,
            Phase::Stopped(reason) => VpnState::Stopped(*reason),
            Phase::OffUntilBack { .. } => VpnState::Stopped(VpnStopReason::WorkspaceAway),
        }
    }

    /// The server the running tunnel's packets go to.
    pub(crate) fn runs_to(&self) -> Option<u64> {
        match self.phase {
            Phase::Connected { server, .. } => Some(server),
            _ => None,
        }
    }

    pub(crate) fn want(&self) -> Want {
        self.want
    }

    pub(crate) fn away_since_ms(&self) -> Option<u64> {
        self.away_since_ms
    }

    /// Whether the last try ended because its path may not carry VPN: a wait that is over as
    /// soon as it may.
    pub(crate) fn waits_for_a_path(&self) -> bool {
        matches!(
            self.phase,
            Phase::Waiting {
                because: Some(
                    VpnRetryReason::RelayMayNotCarry | VpnRetryReason::VolunteerNotRelaying
                ),
                ..
            }
        )
    }

    /// Whether a tunnel on try `attempt` is said to be blocked: its usual tries are spent, and
    /// the helper has the block in force.
    fn says_blocked(&self, attempt: u32) -> bool {
        attempt > TRIES && self.blocking() == Some(true)
    }

    /// The server the tunnel is for, while it is for one.
    pub(crate) fn server(&self) -> Option<u64> {
        match self.phase {
            Phase::Opening { server, .. }
            | Phase::Overlap { server, .. }
            | Phase::Applying { server }
            | Phase::Connected { server, .. }
            | Phase::Waiting { server, .. }
            | Phase::Paused { server, .. } => Some(server),
            Phase::Off | Phase::Limited | Phase::Stopped(_) | Phase::OffUntilBack { .. } => None,
        }
    }

    /// When the block ends by itself, while the helper's clock runs for it.
    pub(crate) fn block_ends_ms(&self) -> Option<u64> {
        self.ends_ms.filter(|_| self.keeps_blocking())
    }
}

#[cfg(test)]
#[path = "core_tests.rs"]
mod tests;
