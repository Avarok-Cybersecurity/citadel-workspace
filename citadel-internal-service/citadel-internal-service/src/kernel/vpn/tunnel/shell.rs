//! The shell around the tunnel's decisions: each command run through the ports, each result fed
//! back as an event. A pipeline, a helper call or a timer started before the last stop speaks
//! for a tunnel that is gone, so every result carries the generation it was started in.

use citadel_internal_service_types::vpn::{VpnState, VpnStopReason};
use citadel_sdk::vpn::citadel_vpn::{Grant, Want};
use citadel_sdk::vpn::Ended;
use parking_lot::Mutex;
use std::sync::Arc;
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;

use super::ask::{ending, Ask, TunnelStatus};
use super::core::{Ending, Event, Tunnel};
use super::ports::{CitadelEnds, Device, Helper, Surroundings};

/// A note and the generation of the tunnel it speaks for.
type Stamped<S, K> = (u64, Note<S, K>);

enum Note<S, K> {
    Opened(S, K, Result<Grant, Ended>),
    Applied(Result<Device, String>),
    ReadEnded(Ended),
    Unusable(VpnStopReason),
    Due(Event),
}

pub(crate) struct Shell<H, E: CitadelEnds, S> {
    core: Tunnel,
    want: Want,
    helper: Arc<Mutex<H>>,
    ends: E,
    around: S,
    generation: u64,
    tasks: Vec<JoinHandle<()>>,
    /// What was aborted or puts the machine back, until it is over: awaited before the shell ends.
    closing: Vec<JoinHandle<()>>,
    pair: Option<(E::Source, E::Sink)>,
    device: Option<Device>,
    /// What keeps the device of the running read alive.
    held: Option<Box<dyn Send>>,
    grant: Option<Grant>,
    vpn_want: HeldWant<E::Want>,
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
        closing: Vec::new(),
        pair: None,
        device: None,
        held: None,
        grant: None,
        vpn_want: HeldWant::none(),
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
        let turn = self.around.turn().lock_owned().await;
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
                    if matches!(note, Note::ReadEnded(_)) {
                        let now_ms = self.around.now_ms();
                        self.feed(Event::StoppedCarrying { now_ms });
                    }
                    self.take(note)
                }
            };
            self.feed(event);
        }
        self.feed(Event::TurnOff);
        self.cancel();
        for closing in self.closing.drain(..) {
            let _aborted = closing.await;
        }
        // Its helper's socket and its device go before the next tunnel's turn.
        drop(self);
        drop(turn);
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
            Ask::SessionAway => Event::SessionAway {
                now_ms: self.around.now_ms(),
            },
            Ask::SessionBack => Event::SessionBack {
                now_ms: self.around.now_ms(),
            },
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
            Note::Unusable(reason) => Event::Ended(Ending::Unusable(reason)),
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
        let paused = matches!(self.core.state(), VpnState::Paused { .. });
        self.vpn_want.keep_for(self.core.server(), paused);
        self.status
            .send_if_modified(|now| std::mem::replace(now, status.clone()) != status);
    }
}

#[path = "shell_run.rs"]
mod run;
#[path = "shell_want.rs"]
mod want;
use want::HeldWant;

#[cfg(test)]
#[path = "shell_again_tests.rs"]
mod again_tests;
#[cfg(test)]
#[path = "shell_away_tests.rs"]
mod away_tests;
#[cfg(test)]
#[path = "shell_fakes.rs"]
mod fakes;
#[cfg(test)]
#[path = "shell_tests.rs"]
mod tests;
