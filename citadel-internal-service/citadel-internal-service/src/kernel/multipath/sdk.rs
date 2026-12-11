//! The SDK's halves of a channel, as the pieces `ChannelLink` takes.

use super::channel_link::{ChannelLink, FrameSender, HealthProbe};
use crate::kernel::AsyncSink;
use citadel_multipath::messenger::Clock;
use citadel_multipath::path::PeerPath;
use citadel_multipath::{DeviceId, FrameLink, Instant, LinkHealth};
use citadel_sdk::prelude::{P2pPathStatus, PeerChannelRecvHalf, Ratchet, SecBuffer};
use futures::stream::Map;
use futures::StreamExt;
use std::cell::Cell;
use tokio::sync::watch;

impl<R: Ratchet> FrameSender for AsyncSink<R> {
    async fn send_bytes(&mut self, bytes: Vec<u8>) -> Result<(), String> {
        self.lock()
            .await
            .send(bytes)
            .await
            .map_err(|e| e.to_string())
    }
}

/// Milliseconds since the Unix epoch.
#[derive(Copy, Clone, Debug)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Instant {
        let ms = web_time::SystemTime::now()
            .duration_since(web_time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64);
        Instant(ms)
    }
}

/// A peer channel is up while its connection lives, whatever route it takes.
///
/// A server-relayed route counts as up: it is the channel today's direct
/// messages already use, so treating it as up keeps the direct path exactly
/// where it is. The SDK reports no round-trip time here, hence 0.
pub fn health_of(status: &P2pPathStatus, since: Instant) -> LinkHealth {
    if status.closed {
        LinkHealth::Down { since }
    } else {
        LinkHealth::Up { rtt_ms: 0 }
    }
}

/// Health from the SDK's path-status watch, remembering when it went down.
pub struct PathStatusProbe<K> {
    status: watch::Receiver<P2pPathStatus>,
    clock: K,
    down_since: Cell<Option<Instant>>,
}

impl<K: Clock> PathStatusProbe<K> {
    pub fn new(status: watch::Receiver<P2pPathStatus>, clock: K) -> Self {
        Self {
            status,
            clock,
            down_since: Cell::new(None),
        }
    }
}

impl<K: Clock> HealthProbe for PathStatusProbe<K> {
    fn health(&self) -> LinkHealth {
        let status = self.status.borrow();
        if !status.closed {
            self.down_since.set(None);
        } else if self.down_since.get().is_none() {
            self.down_since.set(Some(self.clock.now()));
        }
        health_of(
            &status,
            self.down_since.get().unwrap_or_else(|| self.clock.now()),
        )
    }
}

type Bytes<R> = Map<PeerChannelRecvHalf<R>, fn(SecBuffer) -> Vec<u8>>;

fn to_vec(buf: SecBuffer) -> Vec<u8> {
    buf.into_buffer().to_vec()
}

/// One peer's channel as a `PeerPath` to its (single, today) device.
pub struct PeerChannelPath<R: Ratchet, K> {
    link: ChannelLink<AsyncSink<R>, Bytes<R>, PathStatusProbe<K>>,
    device: DeviceId,
}

pub fn peer_path<R: Ratchet, K: Clock>(
    sink: AsyncSink<R>,
    recv: PeerChannelRecvHalf<R>,
    status: watch::Receiver<P2pPathStatus>,
    clock: K,
    device: DeviceId,
) -> PeerChannelPath<R, K> {
    let bytes: Bytes<R> = recv.map(to_vec as fn(SecBuffer) -> Vec<u8>);
    PeerChannelPath {
        link: ChannelLink::new(sink, bytes, PathStatusProbe::new(status, clock)),
        device,
    }
}

impl<R: Ratchet, K: Clock> FrameLink for PeerChannelPath<R, K> {
    type Error = super::ChannelError;

    async fn send(&mut self, frame: citadel_multipath::Frame) -> Result<(), Self::Error> {
        self.link.send(frame).await
    }

    async fn recv(&mut self) -> Result<citadel_multipath::Frame, Self::Error> {
        self.link.recv().await
    }

    fn health(&self) -> LinkHealth {
        self.link.health()
    }
}

impl<R: Ratchet, K: Clock> PeerPath for PeerChannelPath<R, K> {
    fn device(&self) -> DeviceId {
        self.device
    }
}
