//! What waits to leave for the TURN server.
//!
//! Over a stream nothing is lost, so a line slower than what is sent makes a queue that only grows,
//! and a datagram relayed out of it is old. Whoever relays datagrams expects some to be lost and
//! slows down when they are; it cannot see a queue. So a relayed datagram that has waited too long
//! is dropped here. A request to the server itself never is: on a stream it is sent only once.

use super::codec::CHANNEL_MIN;
use citadel_io::tokio::io::{AsyncWrite, AsyncWriteExt};
use citadel_io::tokio::sync::mpsc;
use citadel_io::tokio::time::Instant;
use std::time::Duration;

/// The type of a STUN message that carries a datagram for a peer without a channel (RFC 8656 §18.1).
const SEND_INDICATION: u16 = 0x0016;
/// A sound older than this has missed its place in a call.
const RELAYED_PATIENCE: Duration = Duration::from_millis(200);

pub(crate) struct Queued {
    since: Instant,
    pub frame: Vec<u8>,
}

/// The way into the queue.
#[derive(Clone)]
pub(crate) struct LinkSender(mpsc::Sender<Queued>);

pub(crate) fn link_queue(frames: usize) -> (LinkSender, mpsc::Receiver<Queued>) {
    let (tx, rx) = mpsc::channel(frames);
    (LinkSender(tx), rx)
}

impl LinkSender {
    pub async fn send(&self, frame: Vec<u8>) -> Result<(), mpsc::error::SendError<Queued>> {
        self.0.send(Queued::now(frame)).await
    }

    pub fn try_send(&self, frame: Vec<u8>) -> Result<(), mpsc::error::TrySendError<Queued>> {
        self.0.try_send(Queued::now(frame))
    }
}

impl Queued {
    fn now(frame: Vec<u8>) -> Self {
        Self {
            since: Instant::now(),
            frame,
        }
    }

    fn is_too_old(&self) -> bool {
        is_relayed(&self.frame) && self.since.elapsed() > RELAYED_PATIENCE
    }
}

/// Whether `frame` carries a datagram for a peer: ChannelData, or a Send indication.
fn is_relayed(frame: &[u8]) -> bool {
    let Some(first) = frame.first_chunk::<2>() else {
        return false;
    };
    let first = u16::from_be_bytes(*first);
    first == SEND_INDICATION || first >> 14 == CHANNEL_MIN >> 14
}

/// Each frame is on its way before the next is chosen, so what waits, waits here.
pub(crate) async fn stream_writer<W: AsyncWrite>(writer: W, mut rx: mpsc::Receiver<Queued>) {
    let mut writer = std::pin::pin!(writer);
    let mut dropped: u64 = 0;
    while let Some(queued) = rx.recv().await {
        if queued.is_too_old() {
            dropped += 1;
            log::trace!(target: "citadel", "TURN stream is behind: {dropped} relayed datagrams dropped as too old");
            continue;
        }
        let written = async {
            writer.write_all(&queued.frame).await?;
            writer.flush().await
        };
        if let Err(err) = written.await {
            log::warn!(target: "citadel", "TURN stream write failed: {err}");
            return;
        }
    }
}

#[cfg(test)]
#[path = "link_queue_tests.rs"]
mod tests;
