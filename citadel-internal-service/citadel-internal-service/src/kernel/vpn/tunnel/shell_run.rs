//! The shell's commands: each run through the ports, its result coming back as a note.

use citadel_internal_service_types::vpn::VpnState;
use citadel_sdk::vpn::{open, read, Ended};
use std::time::Duration;

use super::super::core::{Command, Event, LOOK_EVERY_MS};
use super::super::ports::{CitadelEnds, Helper, NotTaken, Surroundings};
use super::{Note, Shell};
use crate::kernel::vpn::KILL_SWITCH_HOLD_SECS;

impl<H: Helper, E: CitadelEnds, S: Surroundings> Shell<H, E, S> {
    /// Whatever was started for the tunnel so far stops speaking for it.
    pub(super) fn cancel(&mut self) {
        self.generation += 1;
        self.closing.retain(|task| !task.is_finished());
        for task in self.tasks.drain(..) {
            task.abort();
            self.closing.push(task);
        }
        self.pair = None;
        self.device = None;
        self.held = None;
    }

    pub(super) fn spawn_note(
        &mut self,
        work: impl std::future::Future<Output = Note<E::Source, E::Sink>> + Send + 'static,
    ) {
        let (generation, notes) = (self.generation, self.notes.clone());
        let task = tokio::spawn(async move {
            let _gone = notes.send((generation, work.await));
        });
        self.tasks.push(task);
    }

    fn due_at(&mut self, ms: u64, event: Event) {
        self.due_in(ms.saturating_sub(self.around.now_ms()), event);
    }

    fn due_in(&mut self, wait: u64, event: Event) {
        self.spawn_note(async move {
            tokio::time::sleep(Duration::from_millis(wait)).await;
            Note::Due(event)
        });
    }

    pub(super) fn run_command(&mut self, command: Command) {
        match command {
            Command::Open { server, want } => {
                self.cancel();
                match self.ends.take(server) {
                    Ok(mut pair) => {
                        self.vpn_want.take_for(server, || E::want(&pair.1));
                        self.spawn_note(async move {
                            let granted = open(&mut pair, want).await;
                            Note::Opened(pair.0, pair.1, granted)
                        })
                    }
                    // No connection to the server yet: lost, and tried again in a moment.
                    Err(NotTaken::NotYet | NotTaken::StillClosing) => {
                        self.spawn_note(async { Note::ReadEnded(Ended::CitadelEnded) })
                    }
                    Err(NotTaken::Unusable(reason)) => {
                        self.spawn_note(async move { Note::Unusable(reason) })
                    }
                }
            }
            Command::Apply(plan) => {
                let (helper, carriers) = (self.helper.clone(), self.around.carriers());
                self.spawn_note(async move {
                    let applied = crate::rt::spawn_blocking(move || {
                        helper.lock().apply(&plan, carriers, KILL_SWITCH_HOLD_SECS)
                    })
                    .await;
                    Note::Applied(applied.unwrap_or_else(|why| Err(why.to_string())))
                });
            }
            Command::Read => {
                let (Some(device), Some(pair), Some(grant)) =
                    (self.device.take(), self.pair.take(), self.grant.clone())
                else {
                    return self.spawn_note(async { Note::ReadEnded(Ended::OsEnded) });
                };
                self.held = Some(device.held);
                let (os, want) = ((device.source, device.sink), self.want);
                self.spawn_note(async move { Note::ReadEnded(read(os, pair, want, grant).await) });
            }
            Command::Stop => {
                self.cancel();
                let helper = self.helper.clone();
                let stopping = crate::rt::spawn(async move {
                    match crate::rt::spawn_blocking(move || helper.lock().stop()).await {
                        Ok(Ok(())) => {}
                        Ok(Err(why)) => {
                            log::warn!(target: "citadel", "[VPN] the helper did not stop: {why}")
                        }
                        Err(why) => {
                            log::warn!(target: "citadel", "[VPN] the stop did not finish: {why}")
                        }
                    }
                });
                self.closing.push(stopping);
            }
            Command::Hold => {
                self.cancel();
                if self.core.state() == VpnState::Blocked {
                    self.due_in(LOOK_EVERY_MS.into(), Event::LookDue);
                }
            }
            Command::RetryIn { ms } => {
                let for_path = matches!(
                    self.core.state(),
                    VpnState::Reconnecting {
                        because: Some(_),
                        ..
                    }
                );
                let wait = self.vpn_want.wait(ms, for_path);
                self.spawn_note(async move {
                    wait.await;
                    Note::Due(Event::RetryDue)
                })
            }
            Command::ResumeAt { ms } => self.due_at(ms, Event::Resume),
            Command::LimitAt { ms } => self.due_at(ms, Event::AwayTooLong),
            Command::Unprotected => {
                let _said = self.around.protection().lost();
            }
            Command::ProtectedAgain => {
                let _said = self.around.protection().back();
            }
            Command::BlockingEnded(why) => self.around.blocking_ended(why),
            Command::NotPlanned(why) => {
                log::warn!(target: "citadel", "[VPN] the grant could not be planned: {why:?}");
            }
        }
    }
}
