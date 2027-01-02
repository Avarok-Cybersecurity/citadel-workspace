//! How the tunnel moves from phase to phase: [`Tunnel::on`], the decisions' one entry.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnStopReason};
use citadel_sdk::types::proto::PathKind;
use citadel_sdk::vpn::citadel_vpn::{
    plan, ClientChoices, CloseReason, Grant, PlanBuildError, RefuseReason,
};

use super::core::{
    delay_ms, Command, Ending, Event, Phase, Tunnel, VpnPathRefusal, MAX_PAUSE_SECS,
};
use super::core_rules::{InForce, Lifts, Next};

impl Tunnel {
    pub(crate) fn on(&mut self, event: Event) -> Vec<Command> {
        let (next, commands) = self.next(event.clone());
        self.follow_rules(&event, &commands);
        if matches!(
            event,
            Event::TurnOff | Event::SessionAway | Event::ServerKey { .. } | Event::Granted { .. }
        ) {
            self.cannot_record = false;
        }
        if let Some(next) = next {
            self.phase = next;
        }
        commands
    }

    pub(super) fn open(&self, server: u64, attempt: u32) -> Next {
        if !self.session_up {
            return (Some(self.waits_for_session(server)), vec![]);
        }
        let open = Command::Open {
            server,
            want: self.want,
        };
        (Some(Phase::Opening { server, attempt }), vec![open])
    }

    fn planned(&mut self, server: u64, grant: Grant, accept_overlap: bool) -> Next {
        let choices = ClientChoices {
            accept_overlap,
            ..self.choices.clone()
        };
        match plan(&grant, &choices, &self.local) {
            Ok(plan) => (Some(Phase::Applying { server }), vec![Command::Apply(plan)]),
            Err(PlanBuildError::Overlap { .. }) => (Some(Phase::Overlap { server, grant }), vec![]),
            Err(why) => {
                let (over, mut commands) = self.over(Phase::Stopped(VpnStopReason::GrantUnusable));
                commands.push(Command::NotPlanned(why));
                (over, commands)
            }
        }
    }

    /// Every ending has its place here, with no arm for the rest: a new one does not compile
    /// until someone decided what it is. Each goes through `over`, `retry` or
    /// `hold_if_blocking`, and none of those lifts a block.
    fn ended(&mut self, server: u64, attempt: u32, ending: Ending) -> Next {
        self.cannot_record = matches!(
            ending,
            Ending::Refused(RefuseReason::CannotRecord) | Ending::Closed(CloseReason::CannotRecord)
        );
        match ending {
            Ending::Refused(RefuseReason::NotForYou) | Ending::Closed(CloseReason::NotForYou) => {
                self.over(Phase::Stopped(VpnStopReason::NotForYou))
            }
            Ending::Refused(RefuseReason::NotOffered | RefuseReason::Closing)
            | Ending::Closed(CloseReason::NoLongerOffered) => {
                self.over(Phase::Stopped(VpnStopReason::NoLongerOffered))
            }
            Ending::Refused(RefuseReason::WouldLoop) => {
                self.over(Phase::Stopped(VpnStopReason::WouldLoop))
            }
            Ending::Refused(RefuseReason::OverLimit) | Ending::Closed(CloseReason::OverLimit) => {
                self.over(Phase::Limited)
            }
            Ending::PathTooNarrow | Ending::Closed(CloseReason::PathTooNarrow) => {
                self.over(Phase::Stopped(VpnStopReason::PathTooNarrow))
            }
            // A direct path carries whatever a server with VPN lets through at all.
            Ending::PathRefused(VpnPathRefusal::RelayNotAllowed {
                path: PathKind::Direct,
            }) => self.over(Phase::Stopped(VpnStopReason::ServerHasNoVpn)),
            // That path never carries VPN: a wait for one that does, not a rule.
            Ending::PathRefused(VpnPathRefusal::RelayNotAllowed {
                path: PathKind::ServerRelay,
            })
            // The connection makes the route again on a relay that may; the shell opens as soon
            // as it does (`VpnWant::carried`), or at the next wait.
            | Ending::PathRefused(VpnPathRefusal::RelayNotOurs { path: _ }) => {
                self.retry(server, attempt, Some(VpnRetryReason::RelayMayNotCarry))
            }
            Ending::PathRefused(VpnPathRefusal::VolunteerNotRelaying { path: _ }) => {
                self.retry(server, attempt, Some(VpnRetryReason::VolunteerNotRelaying))
            }
            Ending::PathRefused(VpnPathRefusal::RelayNotAllowed {
                path: PathKind::Turn | PathKind::PeerRelay,
            }) => self.over(Phase::Stopped(VpnStopReason::RelayRuleClosed)),
            Ending::Closed(CloseReason::Stopped) => {
                self.over(Phase::Stopped(VpnStopReason::ExitStopped))
            }
            Ending::Unusable(reason) => self.over(Phase::Stopped(reason)),
            // The pipeline that saw it is spent: ask again under the rules that hold.
            Ending::GrantChanged(_) | Ending::Closed(CloseReason::RecordsChanged) => {
                let (next, mut commands) = self.open(server, 0);
                commands.splice(0..0, self.hold_if_blocking());
                (next, commands)
            }
            Ending::Lost => self.retry(server, attempt, None),
            // A member's exit could not ask its workspace server: no answer is not a no, so it
            // is asked again like a lost connection, and the wait says why.
            Ending::Refused(RefuseReason::CouldNotCheck)
            | Ending::Closed(CloseReason::CouldNotCheck) => {
                self.retry(server, attempt, Some(VpnRetryReason::CouldNotCheck))
            }
            Ending::Refused(RefuseReason::CannotRecord)
            | Ending::Closed(CloseReason::CannotRecord) => self.retry(server, attempt, None),
        }
    }

    /// Another attempt after the next delay, the block held meanwhile where the kill switch is on.
    pub(super) fn retry(
        &mut self,
        server: u64,
        attempt: u32,
        because: Option<VpnRetryReason>,
    ) -> Next {
        if self.gives_up(attempt) && !self.cannot_record {
            let why = match because {
                Some(VpnRetryReason::RelayMayNotCarry) => VpnStopReason::NoDatagramPath,
                _ => VpnStopReason::CouldNotStart,
            };
            return self.over(Phase::Stopped(why));
        }
        let ms = delay_ms(attempt);
        let waiting = Phase::Waiting {
            server,
            attempt: attempt.saturating_add(1),
            next_ms: ms,
            because,
        };
        let mut commands = self.hold_or_let_go();
        commands.push(Command::RetryIn { ms });
        (Some(waiting), commands)
    }

    /// The tunnel is made anew for `server`: over the block where one is in force, so nothing
    /// leaves outside between the two. With the kill switch off what is in force goes first.
    fn anew(&mut self, server: u64) -> Next {
        self.cannot_record = false;
        let (next, mut commands) = self.open(server, 0);
        if self.rules.in_force != InForce::No {
            commands.splice(0..0, self.hold_or_let_go());
        }
        (next, commands)
    }

    pub(super) fn hold_if_blocking(&mut self) -> Vec<Command> {
        match self.keeps_blocking() {
            true => self.hold_or_let_go(),
            false => vec![],
        }
    }

    fn next(&mut self, event: Event) -> Next {
        match (self.phase.clone(), event) {
            (_, Event::TurnOff) => (Some(Phase::Off), self.put_back(Lifts::TurnedOff)),
            (_, Event::TurnOn { server }) => match self.server() {
                Some(current) if current == server => (None, vec![]),
                _ => self.anew(server),
            },
            (_, Event::Change { server, asked }) => {
                self.want = asked.want;
                self.choices = asked.choices;
                self.block_when_dropped = asked.block_when_dropped;
                self.anew(server)
            }
            (Phase::Opening { server, .. }, Event::Granted { grant, local }) => {
                self.local = local;
                self.planned(server, grant, self.choices.accept_overlap)
            }
            (Phase::Overlap { server, grant }, Event::Continue) => {
                self.planned(server, grant, true)
            }
            (Phase::Applying { server }, Event::Applied) => {
                let again = self.carries();
                let commands = std::iter::once(Command::Read).chain(again).collect();
                let connected = Phase::Connected {
                    server,
                    carries: true,
                };
                (Some(connected), commands)
            }
            (Phase::Applying { .. }, Event::ApplyFailed(failed)) => self.apply_failed(failed),
            (Phase::Opening { server, attempt }, Event::Ended(ending)) => {
                self.ended(server, attempt, ending)
            }
            (Phase::Connected { server, .. }, Event::Ended(ending)) => {
                self.ended(server, 0, ending)
            }
            (
                Phase::Waiting {
                    because:
                        Some(
                            VpnRetryReason::ServerAway
                            | VpnRetryReason::ServerNotConfirmed
                            | VpnRetryReason::ServerKeyUnreadable,
                        ),
                    ..
                },
                Event::RetryDue,
            ) => (None, vec![]),
            (
                Phase::Waiting {
                    server, attempt, ..
                },
                Event::RetryDue,
            ) => self.open(server, attempt),
            (Phase::Connected { server, .. }, Event::PathLooked { carries }) => {
                (Some(Phase::Connected { server, carries }), vec![])
            }
            (_, Event::SessionAway) => self.away(),
            (_, Event::ServerKey { doubt }) => self.doubted(doubt),
            (_, Event::SessionBack) => self.back(),
            (_, Event::PutBack) => self.put_back_done(),
            (_, Event::NotPutBack) => self.not_put_back(),
            (_, Event::StopDue) if self.is_undoing() => (None, vec![Command::Stop]),
            (_, Event::Held { blocks }) => self.held(blocks),
            (_, Event::Heard { in_force }) => self.heard(in_force),
            (_, Event::TookForDead) => self.put_back_unasked(VpnStopReason::AgentSilent),
            (_, Event::HelperGone { now_ms }) => self.helper_gone(now_ms),
            (_, Event::HoldDue) => self.hold_due(),
            (_, Event::Pause { seconds, now_ms }) => match self.server() {
                Some(server) => {
                    let until_ms = now_ms + u64::from(seconds.min(MAX_PAUSE_SECS)) * 1_000;
                    let paused = Phase::Paused { server, until_ms };
                    let mut commands = self.put_back(Lifts::Paused);
                    commands.push(Command::ResumeAt { ms: until_ms });
                    (Some(paused), commands)
                }
                None => (None, vec![]),
            },
            (Phase::Paused { server, .. }, Event::Resume) => self.resume(server),
            // Anything else is late news of a phase already left.
            _ => (None, vec![]),
        }
    }
}
