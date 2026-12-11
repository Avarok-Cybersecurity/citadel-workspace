//! A `FrameLink` over any frame sender, byte stream and health source.

use citadel_multipath::{Frame, FrameLink, LinkError, LinkHealth};
use futures::{Stream, StreamExt};
use std::future::Future;

/// Where outgoing frames go: one SDK channel send per frame. `Send`, because
/// the agent's runtime is multi-threaded.
pub trait FrameSender {
    fn send_bytes(&mut self, bytes: Vec<u8>) -> impl Future<Output = Result<(), String>> + Send;
}

/// What the link knows about its own health.
pub trait HealthProbe {
    fn health(&self) -> LinkHealth;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChannelError {
    /// The receive stream ended: the channel is gone.
    Closed,
    /// The channel refused this frame (for example, a path class gate).
    Refused(String),
}

impl LinkError for ChannelError {
    fn is_down(&self) -> bool {
        matches!(self, ChannelError::Closed)
    }
}

pub struct ChannelLink<T, S, H> {
    tx: T,
    rx: S,
    probe: H,
}

impl<T, S, H> ChannelLink<T, S, H> {
    pub fn new(tx: T, rx: S, probe: H) -> Self {
        Self { tx, rx, probe }
    }
}

impl<T, S, H> FrameLink for ChannelLink<T, S, H>
where
    T: FrameSender,
    S: Stream<Item = Vec<u8>> + Unpin,
    H: HealthProbe,
{
    type Error = ChannelError;

    async fn send(&mut self, frame: Frame) -> Result<(), ChannelError> {
        if matches!(self.probe.health(), LinkHealth::Down { .. }) {
            return Err(ChannelError::Closed);
        }
        self.tx
            .send_bytes(frame.0)
            .await
            .map_err(ChannelError::Refused)
    }

    async fn recv(&mut self) -> Result<Frame, ChannelError> {
        self.rx.next().await.map(Frame).ok_or(ChannelError::Closed)
    }

    fn health(&self) -> LinkHealth {
        self.probe.health()
    }
}
