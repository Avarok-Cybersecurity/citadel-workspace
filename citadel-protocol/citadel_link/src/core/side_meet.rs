//! A side attempt that meets the peer first: on a pair ordered by its traffic
//! (`PeerCaps::ordered_by_traffic`), the stage order depends on what the route will carry, which
//! the two ends agree at each meeting, so a side attempt does not re-run the last meeting's plan.

use super::dispatch::since;
use super::{Attempt, LinkCommand, LinkCore, Side};
use crate::kind::Millis;
use crate::path::{PathStage, StageFailure, StageOutcome};
use crate::plan::PathPlan;
use crate::RendezvousVia;

impl LinkCore {
    /// Starts `attempt` with a meeting instead of its first stage.
    pub(super) fn side_meet(&mut self, now: Millis, attempt: Attempt, out: &mut Vec<LinkCommand>) {
        let deadline = now.after(self.cfg.policy.rendezvous_deadline);
        out.push(LinkCommand::Rendezvous {
            attempt: attempt.number,
            via: RendezvousVia::Server,
            deadline,
        });
        self.side = Some(Side {
            attempt,
            deadline,
            meeting: true,
        });
    }

    /// Whether side attempt `attempt` is waiting on its meeting.
    pub(super) fn side_meeting(&self, attempt: u32) -> bool {
        self.side
            .as_ref()
            .is_some_and(|s| s.meeting && s.attempt.number == attempt)
    }

    /// The meeting of side attempt `attempt` ended: with the plan for it, or not at all.
    pub(super) fn side_met(
        &mut self,
        now: Millis,
        attempt: u32,
        met: Result<PathPlan, StageFailure>,
        out: &mut Vec<LinkCommand>,
    ) {
        if !self.side_meeting(attempt) {
            return;
        }
        let Some(Side { mut attempt, .. }) = self.side.take() else {
            return;
        };
        let outcome = StageOutcome {
            stage: PathStage::Coordination,
            result: met.as_ref().map(|_| ()).map_err(|failure| *failure),
            elapsed: since(now, attempt.started),
        };
        attempt.stages.push((outcome, std::time::Duration::ZERO));
        let Ok(plan) = met else {
            return self.side_gave_up(now, attempt, out);
        };
        let first = plan.upgrades().next().map(|(i, _)| i);
        self.plan = Some(plan);
        match first {
            Some(first) => self.side_stage(now, attempt, first, out),
            None => self.side_gave_up(now, attempt, out),
        }
    }
}
