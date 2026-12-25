//! The shell around the tunnel's decisions: each command run through the ports, each result fed
//! back as an event. A pipeline, a helper call or a timer started before the last stop speaks
//! for a tunnel that is gone, so every result carries the generation it was started in.

use citadel_internal_service_types::vpn::VpnState;
use citadel_sdk::vpn::citadel_vpn::{Grant, Want};
use citadel_sdk::vpn::{open, read, Ended};
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::task::AbortHandle;

use super::ask::{ending, Ask, TunnelStatus};
use super::core::{Command, Event, Tunnel};
use super::ports::{CitadelEnds, Device, Helper, Surroundings};
use crate::kernel::vpn::KILL_SWITCH_HOLD_SECS;

/// A note and the generation of the tunnel it speaks for.
type Stamped<S, K> = (u64, Note<S, K>);

enum Note<S, K> {
    Opened(S, K, Result<Grant, Ended>),
    Applied(Result<Device, String>),
    ReadEnded(Ended),
    Due(Event),
}

pub(crate) struct Shell<H, E: CitadelEnds, S> {
    core: Tunnel,
    want: Want,
    helper: Arc<Mutex<H>>,
    ends: E,
    around: S,
    generation: u64,
    tasks: Vec<AbortHandle>,
    pair: Option<(E::Source, E::Sink)>,
    device: Option<Device>,
    /// What keeps the device of the running read alive.
    held: Option<Box<dyn Send>>,
    grant: Option<Grant>,
    notes: mpsc::UnboundedSender<Stamped<E::Source, E::Sink>>,
    status: watch::Sender<TunnelStatus>,
}

/// Starts a tunnel: the asks go in, the status comes out. It ends when every ask sender is gone.
pub(crate) fn start<H: Helper, E: CitadelEnds, S: Surroundings>(
    core: Tunnel,
    want: Want,
    helper: H,
    ends: E,
    around: S,
) -> (mpsc::UnboundedSender<Ask>, watch::Receiver<TunnelStatus>) {
    let (asks_tx, asks) = mpsc::unbounded_channel();
    let (notes, notes_rx) = mpsc::unbounded_channel();
    let first = TunnelStatus {
        state: core.state(),
        server: None,
        resolvers: Vec::new(),
    };
    let (status, status_rx) = watch::channel(first);
    let shell = Shell {
        core,
        want,
        helper: Arc::new(Mutex::new(helper)),
        ends,
        around,
        generation: 0,
        tasks: Vec::new(),
        pair: None,
        device: None,
        held: None,
        grant: None,
        notes,
        status,
    };
    crate::rt::spawn(shell.run(asks, notes_rx));
    (asks_tx, status_rx)
}

impl<H: Helper, E: CitadelEnds, S: Surroundings> Shell<H, E, S> {
    async fn run(
        mut self,
        mut asks: mpsc::UnboundedReceiver<Ask>,
        mut notes: mpsc::UnboundedReceiver<Stamped<E::Source, E::Sink>>,
    ) {
        loop {
            let event = tokio::select! {
                ask = asks.recv() => match ask {
                    Some(ask) => self.event_of(ask),
                    None => break,
                },
                Some((generation, note)) = notes.recv() => {
                    // Aborts stop most stale notes; this drops one sent just before its abort.
                    if generation != self.generation {
                        continue;
                    }
                    self.take(note)
                }
            };
            self.feed(event);
        }
        self.feed(Event::TurnOff);
    }

    fn event_of(&self, ask: Ask) -> Event {
        match ask {
            Ask::TurnOn { server } => Event::TurnOn { server },
            Ask::TurnOff => Event::TurnOff,
            Ask::Pause { seconds } => Event::Pause {
                seconds,
                now_ms: self.around.now_ms(),
            },
            Ask::Resume => Event::Resume,
            Ask::Continue => Event::Continue,
        }
    }

    fn take(&mut self, note: Note<E::Source, E::Sink>) -> Event {
        match note {
            Note::Opened(source, sink, Ok(grant)) => {
                self.pair = Some((source, sink));
                self.grant = Some(grant.clone());
                let local = self.around.local_networks();
                Event::Granted { grant, local }
            }
            Note::Opened(_, _, Err(ended)) | Note::ReadEnded(ended) => Event::Ended(ending(ended)),
            Note::Applied(Ok(device)) => {
                self.device = Some(device);
                Event::Applied
            }
            Note::Applied(Err(why)) => {
                log::warn!(target: "citadel", "[VPN] the helper did not apply the plan: {why}");
                Event::ApplyFailed
            }
            Note::Due(event) => event,
        }
    }

    fn feed(&mut self, event: Event) {
        for command in self.core.on(event) {
            self.run_command(command);
        }
        let status = TunnelStatus {
            state: self.core.state(),
            server: self.core.server(),
            resolvers: match (self.core.state(), &self.grant) {
                (VpnState::Connected, Some(grant)) => grant.resolvers.clone(),
                _ => Vec::new(),
            },
        };
        self.status
            .send_if_modified(|now| std::mem::replace(now, status.clone()) != status);
    }

    /// Whatever was started for the tunnel so far stops speaking for it.
    fn cancel(&mut self) {
        self.generation += 1;
        self.tasks.drain(..).for_each(|task| task.abort());
        self.pair = None;
        self.device = None;
        self.held = None;
    }

    fn spawn_note(
        &mut self,
        work: impl std::future::Future<Output = Note<E::Source, E::Sink>> + Send + 'static,
    ) {
        let (generation, notes) = (self.generation, self.notes.clone());
        let task = tokio::spawn(async move {
            let _gone = notes.send((generation, work.await));
        });
        self.tasks.push(task.abort_handle());
    }

    fn run_command(&mut self, command: Command) {
        match command {
            Command::Open { server, want } => {
                self.cancel();
                match self.ends.take(server) {
                    Some(mut pair) => self.spawn_note(async move {
                        let granted = open(&mut pair, want).await;
                        Note::Opened(pair.0, pair.1, granted)
                    }),
                    // No connection to the server yet: lost, and tried again in a moment.
                    None => self.spawn_note(async { Note::ReadEnded(Ended::CitadelEnded) }),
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
                crate::rt::spawn(async move {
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
            }
            Command::Hold => self.cancel(),
            Command::RetryIn { ms } => self.spawn_note(async move {
                tokio::time::sleep(Duration::from_millis(u64::from(ms))).await;
                Note::Due(Event::RetryDue)
            }),
            Command::ResumeAt { ms } => {
                let wait = ms.saturating_sub(self.around.now_ms());
                self.spawn_note(async move {
                    tokio::time::sleep(Duration::from_millis(wait)).await;
                    Note::Due(Event::Resume)
                });
            }
            Command::NotPlanned(why) => {
                log::warn!(target: "citadel", "[VPN] the grant could not be planned: {why:?}");
            }
        }
    }
}

#[cfg(test)]
#[path = "shell_fakes.rs"]
mod fakes;
#[cfg(test)]
#[path = "shell_tests.rs"]
mod tests;
