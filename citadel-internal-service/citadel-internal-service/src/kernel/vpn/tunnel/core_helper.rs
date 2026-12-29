//! The helper went away under a tunnel, or answers again. What runs there next blocks from its
//! journal, so the block is asked for again, and the tunnel is made again over it.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnStopReason};

use super::core::{delay_ms, ApplyFailed, Command, InForce, Phase, Tunnel, TurnedOnBy};
use super::core_rules::{Lifts, Next};

/// A helper that stayed this long before it went away again starts the waits over.
const STAYED_MS: u64 = 60_000;

impl Tunnel {
    /// The helper said whether it blocks.
    pub(super) fn held(&mut self, blocks: bool) -> Next {
        if !blocks && self.rules.in_force == InForce::Yes {
            return self.put_back_unasked(VpnStopReason::NothingInForce);
        }
        self.rules.in_force = match blocks {
            true => InForce::Yes,
            false => InForce::No,
        };
        self.rules.held = blocks;
        self.helper_back()
    }

    /// The helper heard that the agent is alive, and said whether anything is in force.
    pub(super) fn heard(&mut self, in_force: bool) -> Next {
        match !in_force && self.rules.in_force == InForce::Yes {
            true => self.put_back_unasked(VpnStopReason::NothingInForce),
            false => (None, vec![]),
        }
    }

    /// Everything is put back, and neither the agent nor the person asked for it. A person's
    /// tunnel that was to block is off, and they are told why. One the start-up file turned on goes
    /// on as soon as the session allows, and so does one that blocks nothing.
    pub(super) fn put_back_unasked(&mut self, why: VpnStopReason) -> Next {
        let was_blocking = self.keeps_blocking();
        let was_in_force = self.rules.in_force != InForce::No;
        // A turn-off or a pause under way has its own answer to come.
        if self.is_undoing() {
            return (None, vec![]);
        }
        self.rules.in_force = InForce::No;
        self.rules.held = false;
        let mut commands = vec![Command::Quiet];
        match (was_blocking, self.server()) {
            (true, _) => {}
            (false, Some(server)) if was_in_force => {
                let (next, open) = self.open(server, 0);
                commands.extend(open);
                return (next, commands);
            }
            (false, _) => return (None, vec![]),
        }
        match (self.turned_on_by, self.server()) {
            (TurnedOnBy::Person, _) => {
                commands.push(Command::Exposed(why));
                (Some(Phase::Stopped(why)), commands)
            }
            (TurnedOnBy::StartUpFile, server) => {
                commands.extend(self.say_unprotected());
                let Some(server) = server else {
                    return (None, commands);
                };
                if !self.session_up {
                    return (Some(Phase::OffUntilBack { server }), commands);
                }
                let (next, open) = self.open(server, 0);
                commands.extend(open);
                (next, commands)
            }
        }
    }

    /// It answers: a tunnel that waited for it is made again.
    pub(super) fn helper_back(&mut self) -> Next {
        match self.phase {
            Phase::Waiting {
                server,
                because: Some(VpnRetryReason::HelperLost),
                ..
            } => self.open(server, 0),
            _ => (None, vec![]),
        }
    }

    pub(super) fn hold_due(&mut self) -> Next {
        if self.is_undoing() {
            return (None, vec![]);
        }
        match self.rules.in_force {
            InForce::No => self.helper_back(),
            // The helper blocks from its journal whatever the setting: with the kill switch off
            // that goes first.
            InForce::Yes | InForce::Unknown => (None, vec![self.hold_or_stop()]),
        }
    }

    /// The helper's connection ended, with something of this tunnel in force.
    pub(super) fn helper_gone(&mut self, now_ms: u64) -> Next {
        // A turn-off that was not confirmed asks again by itself.
        match self.rules.in_force == InForce::No || self.is_undoing() {
            true => (None, vec![]),
            false => self.wait_for_helper(now_ms),
        }
    }

    /// At once the first time, later each time it goes away again.
    fn wait_for_helper(&mut self, now_ms: u64) -> Next {
        let stayed = self
            .rules
            .lost_ms
            .is_none_or(|last| now_ms.saturating_sub(last) >= STAYED_MS);
        self.rules.losses = match stayed {
            true => 0,
            false => self.rules.losses.saturating_add(1),
        };
        self.rules.lost_ms = Some(now_ms);
        self.rules.held = false;
        let ms = self.rules.losses.checked_sub(1).map_or(0, delay_ms);
        let again = Command::HoldIn { ms };
        match self.phase {
            Phase::Applying { server }
            | Phase::Connected { server, .. }
            | Phase::Waiting {
                server,
                because: Some(VpnRetryReason::HelperLost),
                ..
            } => {
                let waiting = Phase::Waiting {
                    server,
                    attempt: self.rules.losses,
                    next_ms: ms,
                    because: Some(VpnRetryReason::HelperLost),
                };
                (Some(waiting), vec![Command::Quiet, again])
            }
            _ => (None, vec![again]),
        }
    }

    /// The helper answered the plan with a failure, or not at all.
    pub(super) fn apply_failed(&mut self, failed: ApplyFailed) -> Next {
        let was_blocking = self.rules.before != InForce::No;
        let refused = Phase::Stopped(VpnStopReason::HelperRefused);
        match failed {
            // What was in force before the plan is again: the block is asked for, so it is known.
            ApplyFailed::Refused => {
                self.rules.in_force = self.rules.before;
                self.rules.held = false;
                self.over(refused)
            }
            ApplyFailed::NoDevice => {
                self.rules.in_force = InForce::Yes;
                self.rules.held = false;
                match was_blocking {
                    true => self.over(refused),
                    // It never was up: nothing stays blocked.
                    false => (Some(refused), self.put_back(Lifts::NeverUp)),
                }
            }
            ApplyFailed::NotReached { now_ms } => {
                self.rules.in_force = self.rules.before;
                match was_blocking || self.rules.keeps_trying {
                    true => self.wait_for_helper(now_ms),
                    false => self.over(Phase::Stopped(VpnStopReason::CouldNotStart)),
                }
            }
            ApplyFailed::HelperGone { now_ms } => self.wait_for_helper(now_ms),
        }
    }
}
