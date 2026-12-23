//! How a session's own attempts to reach a peer through a volunteer ended, as opt-in telemetry
//! keeps them: derived from the SDK's volunteer reports, beside (not inside) its path reports,
//! so an attempt's stages stay what they were. Only this node as an end is reported; a tunnel it
//! forwarded for others is theirs to report. Pure: no I/O.

use citadel_sdk::prelude::VolunteerReport;

/// One attempt to reach `VolunteerRelayReport::target` through a volunteer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VolunteerRelayReport {
    /// The peer this node tried to reach.
    pub target: u64,
    pub outcome: VolunteerRelayOutcome,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VolunteerRelayOutcome {
    /// The volunteer `forwarder` reported the tunnel ready.
    Ready { forwarder: u64 },
    /// The volunteer came back unavailable, or never answered.
    Failed,
    /// This node did not start the attempt; the protocol's name for why (`Limited`,
    /// `NotPermitted`, ...), passed through so a reason this build does not know is still told.
    NotStarted { reason: String },
}

impl VolunteerRelayReport {
    /// The report for `report`, or `None` for one about this node's own forwarding.
    pub fn of(report: &VolunteerReport) -> Option<Self> {
        let (target, outcome) = match report {
            VolunteerReport::Ready(ready) => (
                ready.target,
                VolunteerRelayOutcome::Ready {
                    forwarder: ready.forwarder,
                },
            ),
            VolunteerReport::Failed { target } => (*target, VolunteerRelayOutcome::Failed),
            VolunteerReport::NotStarted { target, reason } => (
                *target,
                VolunteerRelayOutcome::NotStarted {
                    reason: format!("{reason:?}"),
                },
            ),
            VolunteerReport::Event(_)
            | VolunteerReport::Accepted(_)
            | VolunteerReport::Ended(_) => return None,
        };
        Some(Self { target, outcome })
    }
}

#[cfg(test)]
#[path = "volunteer_relay_tests.rs"]
mod tests;
