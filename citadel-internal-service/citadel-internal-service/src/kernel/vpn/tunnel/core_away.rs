//! The account's session lost and back, as the tunnel takes it (docs/plans/vpn/21 §21.3): the
//! kill switch's block ends once the workspace was away for ten minutes without a break, and for
//! nothing else. The helper counts them, from what the agent says here of when the absence began.
//! The session's return ends that clock and opens the tunnel again.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnStopReason};

use super::core::{Command, InForce, KeyDoubt, Phase, Tunnel};
use super::core_rules::Next;

/// What becomes of the block while a server answers that is not known to be the workspace's:
/// another key, none, or a saved one that cannot be read. Decided here and nowhere else.
pub(super) const DOUBTED: DoubtedBlock = DoubtedBlock::EndsAsAnAbsence;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(test), allow(dead_code))] // The other answer: one word above changes it.
pub(super) enum DoubtedBlock {
    /// After the helper's ten minutes, counted once.
    EndsAsAnAbsence,
    /// Only the person ends it.
    StaysOn,
}

/// Who turns a tunnel on again once the helper's clock ended its block.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TurnedOnBy {
    /// Only the person, however soon the session returns.
    Person,
    /// The agent's start-up file: nobody is there to, so the session's return does.
    StartUpFile,
}

impl Tunnel {
    /// A tunnel its start-up file turns on again after an outage that took the last one with it.
    pub(crate) fn after_an_outage(mut self) -> Self {
        self.unprotected = true;
        self
    }

    /// Waiting for the session, with no try spent. The kill switch holds the block meanwhile, and
    /// the helper ends it. Without it everything is put back, and the wait has no limit.
    pub(super) fn away(&mut self, now_ms: u64) -> Next {
        self.session_up = false;
        if self.away_since_ms.is_none() {
            self.away_since_ms = Some(self.absence_began(now_ms));
            // The helper is told, also where it blocks for another reason.
            self.rules.held = false;
        }
        let server = match self.phase {
            Phase::Opening { server, .. }
            | Phase::Overlap { server, .. }
            | Phase::Applying { server }
            | Phase::Connected { server, .. }
            | Phase::Waiting { server, .. } => server,
            // Over, and maybe only blocking: this absence ends that too.
            Phase::Stopped(_) | Phase::Limited => return (None, self.hold_if_blocking()),
            Phase::Off | Phase::Paused { .. } | Phase::OffUntilBack { .. } => {
                return (None, vec![])
            }
        };
        let mut commands = self.hold_or_let_go();
        if self.turned_on_by == TurnedOnBy::StartUpFile && !self.keeps_blocking() {
            commands.extend(self.say_unprotected());
            return (Some(Phase::OffUntilBack { server }), commands);
        }
        (Some(self.waits_for_session(server)), commands)
    }

    /// When the absence found at `now_ms` began. A link ends its session once it has tried to
    /// heal, so the absence began with the link; a tunnel that was down before that was blocked
    /// for another reason, and this absence gets its own ten minutes.
    fn absence_began(&self, now_ms: u64) -> u64 {
        let healing_since = now_ms.saturating_sub(crate::kernel::vpn::link_heals_for_ms());
        self.down_since_ms.unwrap_or(now_ms).max(healing_since)
    }

    pub(super) fn back(&mut self) -> Next {
        self.session_up = true;
        self.doubt = None;
        self.ends_ms = None;
        if self.away_since_ms.take().is_some() {
            // Said to the helper too: its clock ends with it.
            self.rules.held = false;
        }
        let mut commands = self.hold_if_blocking();
        match self.phase {
            Phase::Waiting { server, .. } | Phase::OffUntilBack { server } => {
                let (next, open) = self.open(server, 0);
                commands.extend(open);
                (next, commands)
            }
            // It only blocks: with the session up that has no end.
            Phase::Stopped(_) | Phase::Limited => (None, commands),
            Phase::Off
            | Phase::Opening { .. }
            | Phase::Overlap { .. }
            | Phase::Applying { .. }
            | Phase::Connected { .. }
            | Phase::Paused { .. } => (None, vec![]),
        }
    }

    /// The pause is over: the block is back, and the tunnel over it.
    pub(super) fn resume(&mut self, server: u64, now_ms: u64) -> Next {
        if !self.session_up {
            // Nothing was blocked before: the time counts from here.
            self.away_since_ms = Some(now_ms);
        }
        let mut commands = Vec::new();
        if let Some(plan) = self.plan.clone().filter(|_| self.block_when_dropped) {
            self.rules.in_force = InForce::Unknown;
            self.rules.held = true;
            commands.push(Command::Block(plan));
        }
        let (next, open) = self.open(server, 0);
        commands.extend(open);
        (next, commands)
    }

    /// A server answered that is not taken for the workspace's, so the workspace is away. One with
    /// another key stops the person's tunnel, which stays off until they turn it on.
    pub(super) fn doubted(&mut self, doubt: KeyDoubt, now_ms: u64) -> Next {
        self.doubted_under(DOUBTED, doubt, now_ms)
    }

    pub(super) fn doubted_under(
        &mut self,
        block: DoubtedBlock,
        doubt: KeyDoubt,
        now_ms: u64,
    ) -> Next {
        self.doubt = Some(doubt);
        let (away, mut commands) = self.away(now_ms);
        let next = match (away, doubt, self.turned_on_by) {
            (Some(_), KeyDoubt::Another, TurnedOnBy::Person) => {
                let (over, hold) = self.over(Phase::Stopped(self.away_as()));
                commands.extend(hold);
                over
            }
            (away, _, _) => away,
        };
        match block {
            DoubtedBlock::EndsAsAnAbsence => {}
            DoubtedBlock::StaysOn => {
                // The helper is told of no absence, which ends its clock.
                self.away_since_ms = None;
                let holds = self.keeps_blocking() && !self.is_undoing();
                commands.extend(holds.then(|| self.hold()));
            }
        }
        (next, commands)
    }

    /// What an absence that ended the block is called.
    pub(super) fn away_as(&self) -> VpnStopReason {
        match self.doubt {
            None => VpnStopReason::WorkspaceAway,
            Some(KeyDoubt::NotNamed) => VpnStopReason::WorkspaceNotConfirmed,
            Some(KeyDoubt::Unreadable) => VpnStopReason::WorkspaceKeyUnreadable,
            Some(KeyDoubt::Another) => VpnStopReason::WorkspaceKeyChanged,
        }
    }

    /// Where a tunnel waits while the workspace is away: signing in again is what opens it.
    pub(super) fn waits_for_session(&self, server: u64) -> Phase {
        Phase::Waiting {
            server,
            attempt: 0,
            next_ms: 0,
            because: Some(match self.doubt {
                None => VpnRetryReason::ServerAway,
                Some(KeyDoubt::NotNamed | KeyDoubt::Another) => VpnRetryReason::ServerNotConfirmed,
                Some(KeyDoubt::Unreadable) => VpnRetryReason::ServerKeyUnreadable,
            }),
        }
    }

    pub(super) fn say_unprotected(&mut self) -> Option<Command> {
        let said = std::mem::replace(&mut self.unprotected, true);
        (!said).then_some(Command::Unprotected)
    }

    /// It carries packets: whatever it recovered from is over.
    pub(super) fn carries(&mut self) -> Option<Command> {
        self.down_since_ms = None;
        self.away_since_ms = None;
        std::mem::take(&mut self.unprotected).then_some(Command::ProtectedAgain)
    }
}
