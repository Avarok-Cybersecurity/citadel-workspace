//! The account's session lost and back, as the tunnel takes it: what is blocked meanwhile, how
//! long the tunnel tries to recover, and who turns the VPN on again after that.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnStopReason};

use super::core::{Command, Event, Phase, Tunnel, REOPEN_DELAYS_MS};

/// The longest an outage of the workspace blocks traffic, and the longest a person's tunnel tries
/// to reach its exit once the session is back, whatever the agent's reconnect is doing: it may
/// try for an hour while the server still holds the dropped session.
pub(crate) const MAX_AWAY_MS: u64 = crate::kernel::vpn::KILL_SWITCH_HOLD_SECS as u64 * 1_000;

/// Who turns a tunnel on again once [`MAX_AWAY_MS`] turned it off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TurnedOnBy {
    /// Only the person, however soon the session returns.
    Person,
    /// The agent's start-up file: nobody is there to, so the session's return does.
    StartUpFile,
}

/// How long a tunnel recovering from an outage keeps trying.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Recovery {
    /// Until this Unix time in milliseconds.
    Until(u64),
    /// With no end, traffic going out without the VPN meanwhile.
    NoEnd,
}

impl Tunnel {
    /// A tunnel its start-up file turns on again after an outage that took the last one with it.
    pub(crate) fn after_an_outage(mut self) -> Self {
        self.recovering = Some(Recovery::NoEnd);
        self
    }

    /// Keeps the outage to what comes `next`: over once the tunnel carries packets or gives up,
    /// and its limit's timer set again after a command that ends the running ones.
    pub(super) fn follow_recovery(&mut self, next: Option<&Phase>, commands: &mut Vec<Command>) {
        match next {
            Some(Phase::Connected { .. }) => {
                self.down_since_ms = None;
                if self.recovering.take() == Some(Recovery::NoEnd) {
                    commands.push(Command::ProtectedAgain);
                }
            }
            Some(Phase::Off | Phase::Stopped(_) | Phase::Limited | Phase::Paused { .. }) => {
                self.down_since_ms = None;
                self.recovering = None;
            }
            // Still blocking: what it blocks since is kept for the session's loss.
            Some(Phase::Blocked { .. }) => self.recovering = None,
            _ => {}
        }
        let restarts = |c: &Command| matches!(c, Command::Open { .. } | Command::Hold);
        if let (Some(Recovery::Until(ms)), true) = (self.recovering, commands.iter().any(restarts))
        {
            commands.push(Command::LimitAt { ms });
        }
    }

    /// The wait before try `attempt`: recovering from an outage, the longest one repeats.
    pub(super) fn delay_ms(&self, attempt: u32) -> Option<u32> {
        let longest = self.recovering.and(REOPEN_DELAYS_MS.last());
        REOPEN_DELAYS_MS.get(attempt as usize).or(longest).copied()
    }

    /// What news of the session, or of the time the tunnel has been down, does to it.
    pub(super) fn session(&mut self, event: Event) -> (Option<Phase>, Vec<Command>) {
        match (self.phase.clone(), event) {
            (Phase::Connected { .. }, Event::StoppedCarrying { now_ms }) => {
                self.down_since_ms = Some(now_ms);
                (None, vec![])
            }
            (
                Phase::Opening { server, .. }
                | Phase::Overlap { server, .. }
                | Phase::Applying { server }
                | Phase::Connected { server }
                | Phase::Waiting { server, .. }
                | Phase::Blocked { server },
                Event::SessionAway { now_ms },
            ) => self.away(server, now_ms),
            (Phase::Waiting { server, .. }, Event::SessionBack { now_ms }) if matches!(self.recovering, Some(Recovery::Until(until)) if now_ms >= until) => {
                self.back_late(server)
            }
            (
                Phase::Waiting { server, .. }
                | Phase::Blocked { server }
                | Phase::OffUntilBack { server },
                Event::SessionBack { now_ms },
            ) => {
                if let (TurnedOnBy::Person, false) = (self.turned_on_by, self.block_when_dropped) {
                    self.recovering = Some(Recovery::Until(now_ms + MAX_AWAY_MS));
                }
                self.open(server, 0)
            }
            (phase, Event::AwayTooLong) if matches!(self.recovering, Some(Recovery::Until(_))) => {
                self.out_of_time(phase)
            }
            _ => (None, vec![]),
        }
    }

    /// Waiting for the session, with no try spent. The kill switch holds the block meanwhile, for
    /// [`MAX_AWAY_MS`] from when this outage began: before the session's end, where the tunnel's
    /// link died first. Without it everything is put back, and the wait has no limit.
    fn away(&mut self, server: u64, now_ms: u64) -> (Option<Phase>, Vec<Command>) {
        if self.recovering == Some(Recovery::NoEnd) {
            return (Some(Phase::OffUntilBack { server }), vec![Command::Stop]);
        }
        let commands = match (self.block_when_dropped, self.turned_on_by) {
            (true, _) => {
                // A link ends its session once it has tried to heal: down before that, the tunnel
                // was blocked for another reason, and this outage gets its own ten minutes.
                let outage_ms = now_ms.saturating_sub(crate::kernel::vpn::link_heals_for_ms());
                let since = self.down_since_ms.unwrap_or(now_ms).max(outage_ms);
                self.recovering
                    .get_or_insert(Recovery::Until(since + MAX_AWAY_MS));
                vec![Command::Hold]
            }
            (false, TurnedOnBy::Person) => {
                self.recovering = None;
                vec![Command::Stop]
            }
            (false, TurnedOnBy::StartUpFile) => self.unprotected(),
        };
        let waiting = Phase::Waiting {
            server,
            attempt: 0,
            next_ms: 0,
            because: Some(VpnRetryReason::ServerAway),
        };
        (Some(waiting), commands)
    }

    /// The session returned past the limit and the timer had not run: it stands still while the
    /// machine sleeps.
    fn back_late(&mut self, server: u64) -> (Option<Phase>, Vec<Command>) {
        match self.turned_on_by {
            TurnedOnBy::Person => self.off_for_the_person(VpnStopReason::WorkspaceAway),
            TurnedOnBy::StartUpFile => {
                let (next, open) = self.open(server, 0);
                (next, [self.unprotected(), open].concat())
            }
        }
    }

    /// The outage reached its limit. A person's tunnel goes off, and they are told why. One the
    /// start-up file turned on lifts the block and goes on: waiting for the session, or trying.
    fn out_of_time(&mut self, phase: Phase) -> (Option<Phase>, Vec<Command>) {
        let (server, attempt, because) = match phase {
            Phase::Waiting {
                server,
                attempt,
                because,
                ..
            } => (server, attempt, because),
            Phase::Opening { server, attempt } => (server, attempt, None),
            Phase::Overlap { server, .. } => (server, 0, None),
            // Applying ends by itself in a moment, up or off.
            _ => return (None, vec![]),
        };
        let waits_for_session = because == Some(VpnRetryReason::ServerAway);
        match self.turned_on_by {
            TurnedOnBy::Person if waits_for_session => {
                self.off_for_the_person(VpnStopReason::WorkspaceAway)
            }
            TurnedOnBy::Person => self.off_for_the_person(VpnStopReason::ExitUnreachable),
            TurnedOnBy::StartUpFile if waits_for_session => {
                (Some(Phase::OffUntilBack { server }), self.unprotected())
            }
            TurnedOnBy::StartUpFile => {
                let unprotected = self.unprotected();
                let (next, again) = self.retry(server, attempt, because);
                (next, [unprotected, again].concat())
            }
        }
    }

    fn off_for_the_person(&self, why: VpnStopReason) -> (Option<Phase>, Vec<Command>) {
        let ended = self
            .block_when_dropped
            .then_some(Command::BlockingEnded(why));
        let commands = std::iter::once(Command::Stop).chain(ended).collect();
        (Some(Phase::Stopped(why)), commands)
    }

    /// Everything put back, and trying from here on with no end.
    fn unprotected(&mut self) -> Vec<Command> {
        self.recovering = Some(Recovery::NoEnd);
        vec![Command::Stop, Command::Unprotected]
    }
}
