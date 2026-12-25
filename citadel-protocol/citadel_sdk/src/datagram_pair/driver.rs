//! The I/O around the pair's shell: one task per connection.

use super::{PairGrant, PairIo};
use citadel_io::time::{sleep_until, Instant};
use citadel_io::tokio::sync::{mpsc, watch};
use citadel_negotiation::settings::DatagramPair;
use citadel_negotiation::{
    Command, Input, Millis, NegotiationPolicy, NegotiationState, Negotiator, NegotiatorConfig,
    PeerSupport, SettingId,
};
use citadel_proto::prelude::*;
use std::sync::Arc;
use std::time::Duration;

const SETTING: SettingId = SettingId::DATAGRAM_PAIR;

/// Long and explicit (rule 5): lane frames wait behind whatever the application queued on the
/// same ordered stream, and a passed deadline closes pair negotiation for the connection's life.
pub const PAIR_NEGOTIATION: NegotiationPolicy = NegotiationPolicy {
    proposal_deadline: Duration::from_secs(120),
    apply_deadline: Duration::from_secs(120),
    max_apply_attempts: 1,
    udp_retire_grace: None,
};

/// The pair's task on one connection; dropping it ends the task and closes the seat.
pub struct PairHandle {
    want: mpsc::UnboundedSender<()>,
    up: watch::Receiver<bool>,
    task: citadel_io::tokio::task::JoinHandle<()>,
}

impl PairHandle {
    /// Asks for a pair: the channel has no direct path, and something must go.
    pub fn want(&self) {
        let _ = self.want.send(());
    }

    /// Whether this end holds a proven seat it handed to the connection.
    pub fn is_up(&self) -> bool {
        *self.up.borrow()
    }
}

impl Drop for PairHandle {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// Takes the pair's setting on `lane` now (frames for a setting nobody took are held, then
/// dropped) and drives it for the connection `session_cid` holds to `peer_cid`. Nothing is ever
/// proposed unless both Hellos list the setting.
pub fn take<R: Ratchet>(
    lane: NegotiationLane<R>,
    remote: NodeRemote<R>,
    (session_cid, peer_cid): (u64, u64),
    io: Arc<dyn PairIo>,
    client: NativeClientConfig,
) -> Result<PairHandle, NetworkError> {
    let setting = lane.take_setting(SETTING)?;
    let (want, wants) = mpsc::unbounded_channel();
    let (up_tx, up) = watch::channel(false);
    let ends = Ends {
        remote,
        cids: (session_cid, peer_cid),
        io,
        client,
    };
    let task = citadel_io::tokio::spawn(async move {
        let both = match lane.peer_hello().await {
            Ok(peer) => {
                lane.local_offers(SETTING) && peer.support_for(SETTING) == PeerSupport::InBand
            }
            Err(_) => false,
        };
        if both {
            run(lane, setting, ends, wants, &up_tx).await;
        }
        let _ = up_tx.send_replace(false);
    });
    Ok(PairHandle { want, up, task })
}

struct Ends<R: Ratchet> {
    remote: NodeRemote<R>,
    cids: (u64, u64),
    io: Arc<dyn PairIo>,
    client: NativeClientConfig,
}

/// The seat this end holds, and the one a renewal replaced until it is told so.
#[derive(Default)]
struct Seats {
    held: Option<PairGrant>,
    current: Option<(PairDatagrams, Instant)>,
    retiring: Option<PairDatagrams>,
}

async fn run<R: Ratchet>(
    lane: NegotiationLane<R>,
    setting: SettingLane,
    ends: Ends<R>,
    mut wants: mpsc::UnboundedReceiver<()>,
    up: &watch::Sender<bool>,
) {
    let (local, peer) = ends.cids;
    let Ok(mut negotiator) = Negotiator::new(NegotiatorConfig {
        local,
        peer,
        initial: DatagramPair::None,
        minimum: DatagramPair::None,
        bound: (),
        support: PeerSupport::InBand,
        policy: PAIR_NEGOTIATION,
    }) else {
        return;
    };
    let mut shell = PairShell::new(opens_datagram_pair(local, peer));
    let mut seats = Seats::default();
    let start = Instant::now();
    let now = || Millis(u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX));
    let SettingLane { port, mut frames } = setting;
    let mut inputs: Vec<Input<DatagramPair>> = Vec::new();
    let mut events: Vec<PairEvent> = Vec::new();
    loop {
        while !inputs.is_empty() || !events.is_empty() {
            for input in std::mem::take(&mut inputs) {
                for command in negotiator.step(now(), input) {
                    match command {
                        Command::Send(envelope) => {
                            if port.post(lane.connection(), envelope).is_err() {
                                inputs.push(Input::SendFailed);
                            }
                        }
                        // Rule 1: agreeing settles coordinates; the seat comes after.
                        Command::ApplyLocal { epoch, .. } => inputs.push(Input::LocalOutcome {
                            epoch,
                            result: Ok(()),
                        }),
                        Command::Report(event) => {
                            if let NegotiationState::Applied { agreed, .. } = event.state {
                                events.push(PairEvent::Agreed(agreed));
                            }
                        }
                        Command::Drop { reason, .. } => {
                            log::info!(target: "citadel", "No datagram pair with peer {peer} on this connection: {reason:?}");
                            events.push(PairEvent::Dropped);
                        }
                        Command::ApplyKeyEpoch { .. } | Command::RaiseFloor { .. } => {}
                    }
                }
            }
            for event in std::mem::take(&mut events) {
                for step in shell.step(event) {
                    carry(step, &ends, &mut seats, &mut inputs, &mut events).await;
                }
            }
        }
        let seated = seats.current.is_some();
        let _ = up.send_if_modified(|was| std::mem::replace(was, seated) != seated);
        if shell.is_closed() {
            return;
        }
        let wake = negotiator
            .next_wake()
            .map(|at| start + Duration::from_millis(at.0));
        let watching = seats.current.as_ref().map(|(seat, _)| seat.clone());
        let renew = seats.current.as_ref().map(|(_, at)| *at);
        let retiring = seats.retiring.clone();
        citadel_io::tokio::select! {
            frame = frames.recv() => match frame {
                Some(envelope) => inputs.push(Input::Recv(envelope)),
                None => return close(&mut seats),
            },
            want = wants.recv() => match want {
                Some(()) => events.push(PairEvent::Wanted),
                None => return close(&mut seats),
            },
            _ = until(wake) => inputs.push(Input::Tick),
            _ = until(renew) => events.push(PairEvent::RenewDue),
            ended = ended(watching) => {
                seats.current = None;
                events.push(PairEvent::SeatEnded(ended));
            }
            ended = ended(retiring) => {
                seats.retiring = None;
                events.push(PairEvent::SeatEnded(ended));
            }
        }
    }
}

async fn until(at: Option<Instant>) {
    match at {
        Some(at) => sleep_until(at).await,
        None => std::future::pending().await,
    }
}

async fn ended(seat: Option<PairDatagrams>) -> SeatEnded {
    match seat {
        Some(seat) => seat.ended().await,
        None => std::future::pending().await,
    }
}

fn close(seats: &mut Seats) {
    for seat in [seats.current.take().map(|(s, _)| s), seats.retiring.take()]
        .into_iter()
        .flatten()
    {
        seat.close();
    }
}

#[path = "driver_steps.rs"]
mod steps;
use steps::carry;

/// A fresh pair nonce: 16 random bytes as lowercase hex.
fn fresh_nonce() -> String {
    use citadel_io::RngCore;
    let mut bytes = [0u8; 16];
    citadel_io::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn coordinates(nonce: String, grant: &PairGrant) -> PairCoordinates {
    PairCoordinates {
        nonce,
        relay_id: grant.relay_id.clone(),
    }
}
