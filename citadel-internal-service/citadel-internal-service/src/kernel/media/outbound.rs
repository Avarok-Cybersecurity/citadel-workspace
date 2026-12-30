//! The outbound half of a call: a [`SendQueue`], and the task that empties it as fast as the link
//! takes it.

use super::send_queue::{Frame, Next, Pushed, Room, SendQueue};
use bytes::BytesMut;
use citadel_internal_service_types::MediaDelivery;
use citadel_sdk::citadel_media::{ArrivalReport, FrameFlags, TrackKind};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{DatagramLane, NetworkError, OutboundUdpSender};
use parking_lot::Mutex;
use std::convert::Infallible;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Notify;
use tokio::task::JoinHandle;
use web_time::Instant;

/// Destination for packetized fragments. Abstracted so the outbound path can be
/// exercised in tests without constructing the SDK's UDP subsystem (SBIO).
pub trait FragmentSink: Send + Sync + 'static {
    /// Returns once the link takes another fragment on `lane`; fails once it never will.
    fn room(&self, lane: DatagramLane) -> impl Future<Output = Result<(), NetworkError>> + Send;
    fn send(&self, lane: DatagramLane, fragment: BytesMut) -> Result<(), NetworkError>;
    /// The link's round trip of late; `None` where the transport tells none.
    fn round_trip(&self) -> Option<Duration>;
}

impl FragmentSink for OutboundUdpSender {
    fn room(&self, lane: DatagramLane) -> impl Future<Output = Result<(), NetworkError>> + Send {
        self.room_on(lane)
    }

    fn send(&self, lane: DatagramLane, fragment: BytesMut) -> Result<(), NetworkError> {
        self.send_on(lane, fragment)
    }

    fn round_trip(&self) -> Option<Duration> {
        self.round_trip()
    }
}

/// One encoded frame, as a `MediaSend` carried it.
pub struct Outgoing {
    pub track: u8,
    pub kind: u8,
    pub timestamp: u32,
    pub flags: u8,
    pub payload: Vec<u8>,
    pub delivery: Option<MediaDelivery>,
}

struct Outbox {
    queue: Mutex<SendQueue>,
    pushed: Notify,
}

/// Where the inbound pump leaves the reports of a call: what this end says of the peer's stream goes
/// out with this end's own, and what the peer says of that is read by whoever sends it.
#[derive(Clone)]
pub struct Reports(Arc<Outbox>);

impl Reports {
    pub fn tell(&self, report: ArrivalReport) {
        self.0.queue.lock().report(report);
        self.0.pushed.notify_one();
    }

    pub fn told(&self, report: &ArrivalReport) {
        self.0.queue.lock().told(Instant::now(), report);
    }
}

/// Held behind its own mutex (see `MediaSession::outbound`) so that per-frame
/// sends contend only with each other, not with every handler that touches the
/// global connection map.
pub struct MediaOutbound {
    outbox: Arc<Outbox>,
    sending: JoinHandle<()>,
}

impl MediaOutbound {
    /// Built before any transport half is committed, so a config rejection
    /// cannot strand the peer's only UDP channel. `epoch`: the session's (`epoch_of`).
    pub fn new(sink: impl FragmentSink, epoch: u16) -> Result<Self, NetworkError> {
        let outbox = Arc::new(Outbox {
            queue: Mutex::new(SendQueue::new(epoch)?),
            pushed: Notify::new(),
        });
        let sending = crate::rt::spawn(send_all(outbox.clone(), sink));
        Ok(Self { outbox, sending })
    }

    /// Later fragments go out on `sink`. The epoch and sequence numbers carry on,
    /// so the receiver sees one unbroken stream across the change of transport.
    pub fn replace_sink(&mut self, sink: impl FragmentSink) {
        self.sending.abort();
        self.new_line();
        self.sending = crate::rt::spawn(send_all(self.outbox.clone(), sink));
    }

    /// Another line carries the call, whether or not it is on another sink.
    pub fn new_line(&self) {
        self.outbox.queue.lock().new_line(Instant::now());
        self.outbox.pushed.notify_one();
    }

    /// What the link takes of the picture, when the window is to be told.
    pub fn picture_rate(&self) -> Option<u32> {
        self.outbox.queue.lock().picture_rate(Instant::now())
    }

    pub fn reports(&self) -> Reports {
        Reports(self.outbox.clone())
    }

    /// Whether frames still leave: false once the sink failed and the sender ended.
    pub fn is_sending(&self) -> bool {
        !self.sending.is_finished()
    }

    /// Queues one encoded frame, or says why the link has no place for it.
    pub fn send_frame(&self, frame: Outgoing) -> Result<Pushed, NetworkError> {
        if !self.is_sending() {
            return Err(NetworkError::msg("the call's channel to this peer ended"));
        }
        let frame = Frame {
            track: frame.track,
            kind: track_kind(frame.kind),
            timestamp: frame.timestamp,
            // from_bits, not a truncating variant: reserved bits set by a
            // client mean the sender is speaking a dialect we do not know,
            // and silently masking them off would hide that.
            flags: FrameFlags::from_bits(frame.flags)
                .map_err(|e| NetworkError::msg(format!("invalid frame flags: {e:?}")))?,
            payload: frame.payload.into(),
            repeat: frame.delivery.as_ref().is_some_and(|d| d.repeat),
            resumes: frame.delivery.is_some(),
        };
        let pushed = self.outbox.queue.lock().push(Instant::now(), frame)?;
        self.outbox.pushed.notify_one();
        Ok(pushed)
    }
}

impl Drop for MediaOutbound {
    fn drop(&mut self) {
        self.sending.abort();
    }
}

/// Whether there is room on `lane` now; fails once there never will be.
fn has_room(sink: &impl FragmentSink, lane: DatagramLane) -> Result<bool, NetworkError> {
    let room = futures::FutureExt::now_or_never(sink.room(lane));
    room.transpose().map(|room| room.is_some())
}

/// Ends with the sink. What to send is chosen only once there is room for it, so the choice is
/// made with everything that arrived while the link was busy.
async fn send_all(outbox: Arc<Outbox>, sink: impl FragmentSink) {
    let Err(ended) = send_until_ended(&outbox, &sink).await;
    // Warn: the peer stops hearing this end while it still hears them, and telemetry keeps only
    // warnings.
    warn!(target: "citadel", "[Media] outbound channel ended: {ended}");
}

async fn send_until_ended(
    outbox: &Outbox,
    sink: &impl FragmentSink,
) -> Result<Infallible, NetworkError> {
    loop {
        let room = Room {
            paced: has_room(sink, DatagramLane::Paced)?,
            waits: has_room(sink, DatagramLane::Waits)?,
        };
        let now = Instant::now();
        let next = {
            let mut queue = outbox.queue.lock();
            queue.look(now, sink.round_trip());
            queue.next(now, room)?
        };
        let wait = match next {
            Next::Send(lane, fragment) => {
                sink.send(lane, fragment)?;
                continue;
            }
            Next::Wait(wait) => wait,
        };
        let due = async {
            match wait.until {
                Some(until) => citadel_io::time::sleep(until.duration_since(now)).await,
                None => std::future::pending().await,
            }
        };
        tokio::select! {
            _ = outbox.pushed.notified() => {}
            _ = due => {}
            room = sink.room(DatagramLane::Paced), if wait.paced_room => room?,
            room = sink.room(DatagramLane::Waits), if wait.room => room?,
        }
    }
}

fn track_kind(kind: u8) -> TrackKind {
    // Anything that is not explicitly video is treated as audio, because audio is
    // the stream a call cannot do without — mislabelling video as audio degrades
    // one tile, the reverse would silence the call.
    if kind == TrackKind::Video as u8 {
        TrackKind::Video
    } else {
        TrackKind::Audio
    }
}
