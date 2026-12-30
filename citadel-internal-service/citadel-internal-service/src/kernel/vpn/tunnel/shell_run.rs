//! The shell's commands: each run through the ports, its result coming back as a note.

use citadel_sdk::vpn::citadel_vpn::{Ask, RecordsChoice, Want, Wish};
use citadel_sdk::vpn::{open, read, Ended, Wishes};
use std::time::Duration;

use super::super::core::{Command, Event};
use super::super::live::counted;
use super::super::ports::{CitadelEnds, Helper, NotTaken, Surroundings};
use super::{Call, Due, HelperNote, Note, Shell};

impl<H: Helper, E: CitadelEnds, S: Surroundings> Shell<H, E, S> {
    /// Whatever was started for the tunnel so far stops speaking for it.
    pub(super) fn cancel(&mut self) {
        self.generation += 1;
        for task in self.tasks.drain(..) {
            task.abort();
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

    /// Asks the helper once it has answered everything asked before.
    pub(super) fn call(&self, call: Call) {
        if let Err(lost) = self.calls.send((self.generation, call)) {
            log::error!(target: "citadel", "[VPN] nobody calls the helper: {:?} was not asked", lost.0);
        }
    }

    fn standing_in(&self, wait: u64, due: Due) {
        let (generation, notes) = (self.generation, self.notes.clone());
        drop(tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(wait)).await;
            let _gone = notes.send((generation, Note::Standing(HelperNote::Due(due))));
        }));
    }

    pub(super) fn run_command(&mut self, command: Command) {
        match command {
            Command::Open { server, want } => {
                self.cancel();
                match self.ends.take(server) {
                    Ok(mut pair) => {
                        self.vpn_want.take_for(server, || E::want(&pair.1));
                        self.spawn_note(async move {
                            let granted = open(&mut pair, wishes(want)).await;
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
                let carriers = self.around.carriers();
                self.call(Call::Apply(plan, carriers));
            }
            Command::Read => {
                let (Some(device), Some(pair), Some(grant)) =
                    (self.device.take(), self.pair.take(), self.grant.clone())
                else {
                    return self.spawn_note(async { Note::ReadEnded(Ended::OsEnded) });
                };
                self.held = Some(device.held);
                let os = counted(device.source, device.sink, self.traffic.clone());
                let wishes = wishes(self.core.want());
                self.spawn_note(
                    async move { Note::ReadEnded(read(os, pair, wishes, grant).await) },
                );
            }
            Command::Quiet => self.cancel(),
            Command::Stop => self.call(Call::Stop),
            Command::StopIn { ms } => self.standing_in(ms.into(), Due::Stop),
            Command::Hold => self.call(Call::Hold),
            Command::HoldIn { ms } => self.standing_in(ms.into(), Due::Hold),
            Command::Block(plan) => {
                let carriers = self.around.carriers();
                self.call(Call::Block(plan, carriers));
            }
            Command::RetryIn { ms } => {
                let wait = self.vpn_want.wait(paced(ms), self.core.waits_for_a_path());
                self.spawn_note(async move {
                    wait.await;
                    Note::Due(Event::RetryDue)
                })
            }
            Command::ResumeAt { ms } => {
                let wait = ms.saturating_sub(self.around.now_ms());
                self.spawn_note(async move {
                    tokio::time::sleep(Duration::from_millis(wait)).await;
                    Note::Due(Event::Resume)
                })
            }
            Command::Unprotected => {
                let _said = self.around.protection().lost();
            }
            Command::ProtectedAgain => {
                let _said = self.around.protection().back();
            }
            Command::Exposed(why) => self.around.exposed(why),
            Command::NotPlanned(why) => {
                log::warn!(target: "citadel", "[VPN] the grant could not be planned: {why:?}");
            }
        }
    }
}

/// `want`, by the server's own setting for records, of one that keeps no connections.
fn wishes(want: Want) -> Wishes {
    let ask = Ask {
        want,
        records: RecordsChoice::ServerSetting,
        round: 0,
    };
    Wishes::always(Wish { ask, agreed: None })
}

/// The longest wait drawn from a range, so machines an exit lost together do not all ask it
/// again together; the shorter ones as they are.
fn paced(ms: u32) -> u32 {
    use super::super::core::REOPEN_DELAYS_MS;
    match ms == REOPEN_DELAYS_MS[REOPEN_DELAYS_MS.len() - 1] {
        true => 12_000 + (uuid::Uuid::new_v4().as_u128() % 8_001) as u32,
        false => ms,
    }
}
