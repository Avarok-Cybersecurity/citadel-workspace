//! The shell around the tunnel's decisions: each command run through the ports, each result fed
//! back as an event. A pipeline, a helper call or a timer started before the last stop speaks
//! for a tunnel that is gone, so every result carries the generation it was started in.

use citadel_internal_service_types::vpn::{VpnState, VpnStopReason};
use citadel_sdk::vpn::citadel_vpn::{Grant, Kept};
use citadel_sdk::vpn::Ended;
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::ask::{ending, Ask, TunnelStatus};
use super::core::{ApplyFailed, Ending, Event, Tunnel};
use super::live::{Reports, Traffic};
use super::ports::{CitadelEnds, Device, Helper, HelperFailure, InPlace, Surroundings};

/// A note and the generation of the tunnel it speaks for.
type Stamped<S, K> = (u64, Note<S, K>);

enum Note<S, K> {
    Opened(S, K, Result<Grant, Ended>),
    Applied(Result<Device, HelperFailure>),
    ReadEnded(Ended),
    Unusable(VpnStopReason),
    Kept(Option<Kept>),
    Due(Event),
    /// Of the machine, not of one tunnel: true whatever was started since.
    Standing(HelperNote),
}

/// What is true whichever tunnel is being made.
enum HelperNote {
    Held(Result<InPlace, HelperFailure>),
    Heard(Result<InPlace, HelperFailure>),
    PutBack(Result<(), HelperFailure>),
    Due(Due),
}

/// A timer no later start ends.
#[derive(Clone, Copy)]
enum Due {
    Stop,
    Hold,
}

/// How often the running tunnel's path and, while no call is on it, the helper are looked at.
const LOOK_EVERY: Duration = Duration::from_secs(1);

pub(crate) struct Shell<H, E: CitadelEnds, S> {
    core: Tunnel,
    helper: Arc<Mutex<H>>,
    /// The helper's calls, each made once the one before it was answered.
    calls: mpsc::UnboundedSender<(u64, Call)>,
    ends: E,
    around: S,
    generation: u64,
    tasks: Vec<JoinHandle<()>>,
    pair: Option<(E::Source, E::Sink)>,
    device: Option<Device>,
    /// What keeps the device of the running read alive.
    held: Option<Box<dyn Send>>,
    grant: Option<Grant>,
    /// What the server keeps, as the running tunnel heard it last.
    kept: Option<Kept>,
    vpn_want: HeldWant<E::Want>,
    notes: mpsc::UnboundedSender<Stamped<E::Source, E::Sink>>,
    status: watch::Sender<TunnelStatus>,
    traffic: Arc<Traffic>,
    reports: Reports,
    /// When the helper was last told that the agent is there.
    said_alive: Option<Instant>,
}

/// Starts an account's tunnel: the asks go in, the status comes out. It ends when every ask
/// sender is gone, as the agent does, and leaves the machine to the helper's hold.
pub(crate) fn start<H: Helper, E: CitadelEnds, S: Surroundings>(
    core: Tunnel,
    helper: H,
    ends: E,
    around: S,
) -> (mpsc::UnboundedSender<Ask>, watch::Receiver<TunnelStatus>) {
    let (asks_tx, asks) = mpsc::unbounded_channel();
    let (notes, notes_rx) = mpsc::unbounded_channel();
    let (status, status_rx) = watch::channel(status_of(&core, None, None, None));
    let helper = Arc::new(Mutex::new(helper));
    let calls = calls::answered(helper.clone(), notes.clone());
    let shell = Shell {
        core,
        helper,
        calls,
        ends,
        around,
        generation: 0,
        tasks: Vec::new(),
        pair: None,
        device: None,
        held: None,
        grant: None,
        kept: None,
        vpn_want: HeldWant::none(),
        notes,
        status,
        traffic: Arc::default(),
        reports: Reports::default(),
        said_alive: None,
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
        let mut look = tokio::time::interval(LOOK_EVERY);
        look.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let moves = self.path_moves();
            let event = tokio::select! {
                ask = asks.recv() => match ask {
                    Some(ask) => ask.event(self.around.now_ms()),
                    None => break,
                },
                Some((generation, note)) = notes.recv() => {
                    // Aborts stop most stale notes; this drops one sent just before its abort.
                    if generation != self.generation && !matches!(note, Note::Standing(_)) {
                        continue;
                    }
                    self.take(note)
                }
                _ = look.tick() => self.looked(),
                _ = moves => self.looked(),
            };
            // Whatever woke the loop: what the helper did meanwhile goes first, so nothing is
            // asked of it for a block that is over.
            self.hear_news();
            self.feed(event);
            self.says_it_is_alive();
        }
        self.cancel();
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
                log::warn!(target: "citadel", "[VPN] the helper did not apply the plan: {why:?}");
                let now_ms = self.around.now_ms();
                Event::ApplyFailed(match why {
                    HelperFailure::Refused(_) => ApplyFailed::Refused,
                    HelperFailure::NoDevice(_) => ApplyFailed::NoDevice,
                    HelperFailure::NotReached(_) => ApplyFailed::NotReached { now_ms },
                    HelperFailure::Gone(_) => ApplyFailed::HelperGone { now_ms },
                })
            }
            Note::Kept(kept) => {
                self.kept = kept;
                self.looked()
            }
            Note::Due(event) => event,
            Note::Standing(standing) => self.take_standing(standing),
        }
    }

    fn feed(&mut self, event: Event) {
        let asked_on = matches!(event, Event::TurnOn { .. } | Event::Change { .. });
        if asked_on && self.core.server().is_none() {
            self.call(Call::TurnedOn(self.around.now_ms()));
        }
        for command in self.core.on(event) {
            self.run_command(command);
        }
        let paused = matches!(self.core.state(), VpnState::Paused { .. });
        self.vpn_want.keep_for(self.core.server(), paused);
        self.tell();
    }
}

#[path = "shell_calls.rs"]
mod calls;
#[path = "shell_live.rs"]
mod live;
#[path = "shell_run.rs"]
mod run;
#[path = "shell_want.rs"]
mod want;
#[path = "shell_wish.rs"]
mod wish;
use calls::Call;
use live::status_of;
use want::HeldWant;

#[cfg(test)]
#[path = "shell_again_tests.rs"]
mod again_tests;
#[cfg(test)]
#[path = "shell_alive_tests.rs"]
mod alive_tests;
#[cfg(test)]
#[path = "shell_away_tests.rs"]
mod away_tests;
#[cfg(test)]
#[path = "shell_helper.rs"]
mod fake_helper;
#[cfg(test)]
#[path = "shell_fakes.rs"]
mod fakes;
#[cfg(test)]
#[path = "shell_here.rs"]
mod here;
#[cfg(test)]
#[path = "shell_path_tests.rs"]
mod path_tests;
#[cfg(test)]
#[path = "shell_records_tests.rs"]
mod records_tests;
#[cfg(test)]
#[path = "shell_rig.rs"]
mod rig;
#[cfg(test)]
#[path = "shell_tests.rs"]
mod tests;
