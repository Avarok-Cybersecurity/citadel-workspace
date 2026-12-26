//! How the tunnel moves from phase to phase: [`Tunnel::on`], the decisions' one entry.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnStopReason};
use citadel_sdk::types::proto::PathKind;
use citadel_sdk::vpn::citadel_vpn::{
    plan, ClientChoices, CloseReason, Grant, PlanBuildError, RefuseReason,
};

use super::core::{Command, Ending, Event, Phase, Tunnel, VpnPathRefusal, LOOK, MAX_PAUSE_SECS};

impl Tunnel {
    pub(crate) fn on(&mut self, event: Event) -> Vec<Command> {
        let (next, mut commands) = self.next(event);
        self.follow_recovery(next.as_ref(), &mut commands);
        if let Some(next) = next {
            self.phase = next;
        }
        commands
    }

    pub(super) fn open(&self, server: u64, attempt: u32) -> (Option<Phase>, Vec<Command>) {
        let open = Command::Open {
            server,
            want: self.want,
        };
        (Some(Phase::Opening { server, attempt }), vec![open])
    }

    fn planned(
        &mut self,
        server: u64,
        grant: Grant,
        accept_overlap: bool,
    ) -> (Option<Phase>, Vec<Command>) {
        let choices = ClientChoices {
            accept_overlap,
            ..self.choices.clone()
        };
        match plan(&grant, &choices, &self.local) {
            Ok(plan) => (Some(Phase::Applying { server }), vec![Command::Apply(plan)]),
            Err(PlanBuildError::Overlap { .. }) => (Some(Phase::Overlap { server, grant }), vec![]),
            Err(why) => (
                Some(Phase::Off),
                vec![Command::Stop, Command::NotPlanned(why)],
            ),
        }
    }

    fn ended(
        &mut self,
        server: u64,
        attempt: u32,
        ending: Ending,
    ) -> (Option<Phase>, Vec<Command>) {
        let stopped = |phase| (Some(phase), vec![Command::Stop]);
        match ending {
            Ending::Refused(RefuseReason::NotForYou) | Ending::Closed(CloseReason::NotForYou) => {
                stopped(Phase::Stopped(VpnStopReason::NotForYou))
            }
            Ending::Refused(RefuseReason::NotOffered | RefuseReason::Closing)
            | Ending::Closed(CloseReason::NoLongerOffered) => {
                stopped(Phase::Stopped(VpnStopReason::NoLongerOffered))
            }
            Ending::Refused(RefuseReason::OverLimit) | Ending::Closed(CloseReason::OverLimit) => {
                stopped(Phase::Limited)
            }
            Ending::PathTooNarrow | Ending::Closed(CloseReason::PathTooNarrow) => {
                stopped(Phase::Stopped(VpnStopReason::PathTooNarrow))
            }
            // A direct path carries whatever a server with VPN lets through at all.
            Ending::PathRefused(VpnPathRefusal::RelayNotAllowed {
                path: PathKind::Direct,
            }) => stopped(Phase::Stopped(VpnStopReason::ServerHasNoVpn)),
            // A relay that is not ours is waited out (`ask::ending`): what reaches here is a rule.
            Ending::PathRefused(_) => stopped(Phase::Stopped(VpnStopReason::RelayRuleClosed)),
            Ending::Closed(CloseReason::Stopped) => stopped(Phase::Off),
            Ending::Unusable(reason) => stopped(Phase::Stopped(reason)),
            // The pipeline that saw it is spent: ask again under the rules that hold.
            Ending::GrantChanged(_) => {
                let (next, mut commands) = self.open(server, 0);
                commands.insert(0, Command::Hold);
                (next, commands)
            }
            Ending::Lost => self.retry(server, attempt, None),
            // A member's exit could not ask its workspace server: no answer is not a no, so it
            // is asked again like a lost connection, and the wait says why.
            Ending::Refused(RefuseReason::CouldNotCheck)
            | Ending::Closed(CloseReason::CouldNotCheck) => {
                self.retry(server, attempt, Some(VpnRetryReason::CouldNotCheck))
            }
            Ending::Retry(why) => self.retry(server, attempt, Some(why)),
        }
    }

    /// Another attempt after the next delay, or, with none left, what the kill switch says.
    /// Recovering from an outage there is always one left: its server's agent signs in again on
    /// its own schedule, later than this one's tries would last.
    pub(super) fn retry(
        &mut self,
        server: u64,
        attempt: u32,
        because: Option<VpnRetryReason>,
    ) -> (Option<Phase>, Vec<Command>) {
        let stopped = |phase| (Some(phase), vec![Command::Stop]);
        match self.delay_ms(attempt) {
            Some(ms) => {
                let attempt = attempt + 1;
                let waiting = Phase::Waiting {
                    server,
                    attempt,
                    next_ms: ms,
                    because,
                };
                (Some(waiting), vec![Command::RetryIn { ms }])
            }
            None if self.block_when_dropped => {
                (Some(Phase::Blocked { server }), vec![Command::Hold])
            }
            None => stopped(Phase::Off),
        }
    }

    fn next(&mut self, event: Event) -> (Option<Phase>, Vec<Command>) {
        match (self.phase.clone(), event) {
            (_, Event::TurnOff) => {
                let was_on = self.server().is_some();
                (
                    Some(Phase::Off),
                    if was_on { vec![Command::Stop] } else { vec![] },
                )
            }
            (_, Event::TurnOn { server }) => match self.server() {
                Some(current) if current == server => (None, vec![]),
                Some(_) => {
                    self.recovering = None;
                    self.down_since_ms = None;
                    let (next, mut commands) = self.open(server, 0);
                    commands.insert(0, Command::Stop);
                    (next, commands)
                }
                None => self.open(server, 0),
            },
            (Phase::Opening { server, .. }, Event::Granted { grant, local }) => {
                self.local = local;
                self.planned(server, grant, self.choices.accept_overlap)
            }
            (Phase::Overlap { server, grant }, Event::Continue) => {
                self.planned(server, grant, true)
            }
            (Phase::Applying { server }, Event::Applied) => {
                (Some(Phase::Connected { server }), vec![Command::Read])
            }
            (Phase::Applying { .. }, Event::ApplyFailed) => (Some(Phase::Off), vec![Command::Stop]),
            (Phase::Opening { server, attempt }, Event::Ended(ending)) => {
                self.ended(server, attempt, ending)
            }
            (Phase::Connected { server }, Event::Ended(ending)) => self.ended(server, 0, ending),
            (
                Phase::Waiting {
                    because: Some(VpnRetryReason::ServerAway),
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
            (Phase::Blocked { server }, Event::LookDue) => self.open(server, LOOK),
            (
                _,
                event @ (Event::StoppedCarrying { .. }
                | Event::SessionAway { .. }
                | Event::SessionBack { .. }
                | Event::AwayTooLong),
            ) => self.session(event),
            (_, Event::Pause { seconds, now_ms }) => match self.server() {
                Some(server) => {
                    let until_ms = now_ms + u64::from(seconds.min(MAX_PAUSE_SECS)) * 1_000;
                    let paused = Phase::Paused { server, until_ms };
                    (
                        Some(paused),
                        vec![Command::Stop, Command::ResumeAt { ms: until_ms }],
                    )
                }
                None => (None, vec![]),
            },
            (Phase::Paused { server, .. }, Event::Resume) => self.open(server, 0),
            // Anything else is late news of a phase already left.
            _ => (None, vec![]),
        }
    }
}
