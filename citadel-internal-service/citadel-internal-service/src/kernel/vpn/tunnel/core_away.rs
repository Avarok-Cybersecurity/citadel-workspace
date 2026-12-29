//! The account's session lost and back, as the tunnel takes it (docs/plans/vpn/21 §21.3). The kill
//! switch's block stays however long the workspace is away, and whoever answers in its place: only
//! the VPN itself or the person ends it. The session's return opens the tunnel again.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnStopReason};

use super::core::{Command, InForce, KeyDoubt, Phase, Tunnel};
use super::core_rules::Next;

/// Who turns a tunnel on again once nothing is blocked for it and its session is away.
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

    /// Waiting for the session, with no try spent: blocked where the kill switch is on, and with
    /// everything put back where it is not.
    pub(super) fn away(&mut self) -> Next {
        self.session_up = false;
        let server = match self.phase {
            Phase::Opening { server, .. }
            | Phase::Overlap { server, .. }
            | Phase::Applying { server }
            | Phase::Connected { server, .. }
            | Phase::Waiting { server, .. } => server,
            // Over: what it blocks stays blocked.
            Phase::Stopped(_)
            | Phase::Limited
            | Phase::Off
            | Phase::Paused { .. }
            | Phase::OffUntilBack { .. } => return (None, vec![]),
        };
        let mut commands = self.hold_or_let_go();
        if self.turned_on_by == TurnedOnBy::StartUpFile && !self.keeps_blocking() {
            commands.extend(self.say_unprotected());
            return (Some(Phase::OffUntilBack { server }), commands);
        }
        (Some(self.waits_for_session(server)), commands)
    }

    pub(super) fn back(&mut self) -> Next {
        self.session_up = true;
        self.doubt = None;
        match self.phase {
            Phase::Waiting { server, .. } | Phase::OffUntilBack { server } => {
                let mut commands = self.hold_if_blocking();
                let (next, open) = self.open(server, 0);
                commands.extend(open);
                (next, commands)
            }
            Phase::Off
            | Phase::Opening { .. }
            | Phase::Overlap { .. }
            | Phase::Applying { .. }
            | Phase::Connected { .. }
            | Phase::Paused { .. }
            | Phase::Limited
            | Phase::Stopped(_) => (None, vec![]),
        }
    }

    /// The pause is over: the block is back, and the tunnel over it.
    pub(super) fn resume(&mut self, server: u64) -> Next {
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
    pub(super) fn doubted(&mut self, doubt: KeyDoubt) -> Next {
        self.doubt = Some(doubt);
        let (away, commands) = self.away();
        let next = match (away, doubt, self.turned_on_by) {
            (Some(_), KeyDoubt::Another, TurnedOnBy::Person) => {
                Some(Phase::Stopped(VpnStopReason::WorkspaceKeyChanged))
            }
            (away, _, _) => away,
        };
        (next, commands)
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
        std::mem::take(&mut self.unprotected).then_some(Command::ProtectedAgain)
    }
}
