//! The two ends `get_from_os()` returns. One type each whatever the profile, so nothing above can
//! tell which I/O loop runs.

use citadel_vpn::Packet;
use futures::{Sink, Stream};
use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};

use crate::balanced::{AsyncSink, AsyncSource};
#[cfg(target_os = "linux")]
use crate::balanced_offload::{OffloadSink, OffloadSource};
use crate::threads::{ThreadSink, ThreadSource};

pub(crate) enum SourceKind {
    Async(AsyncSource),
    #[cfg(target_os = "linux")]
    AsyncOffload(OffloadSource),
    Threads(ThreadSource),
}

pub(crate) enum SinkKind {
    Async(AsyncSink),
    #[cfg(target_os = "linux")]
    AsyncOffload(OffloadSink),
    Threads(ThreadSink),
}

/// Packets the OS sends into the tunnel.
pub struct OsPacketSource(pub(crate) SourceKind);

/// Packets the tunnel hands to the OS.
pub struct OsPacketSink(pub(crate) SinkKind);

impl OsPacketSink {
    /// Packets dropped because the inbound queue was full (only `MaxThroughput` queues).
    pub fn dropped(&self) -> u64 {
        match &self.0 {
            SinkKind::Threads(s) => s.dropped(),
            _ => 0,
        }
    }
}

impl Stream for OsPacketSource {
    type Item = io::Result<Packet>;
    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match &mut self.get_mut().0 {
            SourceKind::Async(s) => Pin::new(s).poll_next(cx),
            #[cfg(target_os = "linux")]
            SourceKind::AsyncOffload(s) => Pin::new(s).poll_next(cx),
            SourceKind::Threads(s) => Pin::new(s).poll_next(cx),
        }
    }
}

macro_rules! each_sink {
    ($self:ident, $s:ident => $e:expr) => {
        match &mut $self.get_mut().0 {
            SinkKind::Async($s) => $e,
            #[cfg(target_os = "linux")]
            SinkKind::AsyncOffload($s) => $e,
            SinkKind::Threads($s) => $e,
        }
    };
}

impl Sink<Packet> for OsPacketSink {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        each_sink!(self, s => Pin::new(s).poll_ready(cx))
    }
    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        each_sink!(self, s => Pin::new(s).start_send(item))
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        each_sink!(self, s => Pin::new(s).poll_flush(cx))
    }
    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        each_sink!(self, s => Pin::new(s).poll_close(cx))
    }
}
