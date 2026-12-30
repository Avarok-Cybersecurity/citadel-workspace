//! UDP Internal Interface
//!
//! Provides the internal interface for UDP communication in the Citadel Protocol.
//! Trait definitions are available on all platforms. Concrete transports: QUIC unreliable
//! datagrams (`quic`), a hole-punched raw socket (`raw`) and an unordered WebRTC channel
//! (`webrtc`) on native; the browser's own WebRTC channel (`wasm`) there.

use crate::error::NetworkError;
use crate::macros::ContextRequirements;
use bytes::{Bytes, BytesMut};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{Sink, Stream};
use std::net::SocketAddr;
use std::task::{Context, Poll};
use std::time::Duration;

// ── Platform-independent trait definitions ──────────────────────────────

// `pub` (not `pub(crate)`): surfaced through `UdpSplittableTypes::into_split`, which is reachable via the
// public `PlatformOps` trait.
/// Takes sealed datagrams, on either [`DatagramLane`]: as a `Sink` those that wait for room, and
/// through the methods here the paced ones, which do not wait behind them.
///
/// [`DatagramLane`]: crate::proto::misc::datagram_backlog::DatagramLane
pub trait UdpSink: Sink<Bytes, Error = NetworkError> + Unpin + ContextRequirements {
    /// Ready once a paced datagram may go; pending only while far too much is on its way.
    fn poll_paced_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), NetworkError>>;

    /// Sends one, after [`Self::poll_paced_ready`] said it may go.
    fn send_paced(&mut self, item: Bytes) -> Result<(), NetworkError>;

    /// The link's round trip of late, with whatever waits on the way in it. `None` from a
    /// transport that cannot tell, or that already takes less when it grows.
    fn round_trip(&self) -> Option<Duration>;
}

impl<T: UdpSink + ?Sized> UdpSink for Box<T> {
    fn poll_paced_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        (**self).poll_paced_ready(cx)
    }

    fn send_paced(&mut self, item: Bytes) -> Result<(), NetworkError> {
        (**self).send_paced(item)
    }

    fn round_trip(&self) -> Option<Duration> {
        (**self).round_trip()
    }
}

pub trait UdpStream:
    Stream<Item = Result<(BytesMut, SocketAddr), std::io::Error>> + Unpin + ContextRequirements
{
}
impl<
        T: Stream<Item = Result<(BytesMut, SocketAddr), std::io::Error>> + Unpin + ContextRequirements,
    > UdpStream for T
{
}

/// An unordered, unreliable datagram transport — QUIC datagrams, a hole-punched UDP socket, a
/// WebRTC channel — split into the sender and the receiver two tasks own. The datagram
/// counterpart of [`CitadelStream`](super::citadel_stream::CitadelStream).
///
/// Both halves move buffers, not bytes: the sender takes the sealed datagram as `Bytes` and hands
/// that allocation to the transport, and the receiver yields each datagram in a buffer of its
/// own, which the session decrypts in place.
pub trait DatagramCitadelSocket: ContextRequirements {
    type Sender: UdpSink;
    type Receiver: UdpStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver);
    fn local_addr(&self) -> std::io::Result<SocketAddr>;
    /// Where datagrams go and come from.
    fn peer_addr(&self) -> TargettedSocketAddr;
    /// The transport's hard per-datagram ceiling: header, AEAD trailer and payload.
    fn max_datagram_len(&self) -> Result<usize, NetworkError>;
    /// Whether the session must keep the path open itself (QUIC and ICE keep their own).
    fn needs_manual_ka(&self) -> bool;
}

/// Where a framed route hands the tunnel frames it receives: its pair's volunteer link.
pub(crate) type TunnelFrames = citadel_io::tokio::sync::mpsc::Sender<Bytes>;

#[cfg(not(target_family = "wasm"))]
mod native;
#[cfg(not(target_family = "wasm"))]
mod quic;
#[cfg(not(target_family = "wasm"))]
mod raw;
#[cfg(target_family = "wasm")]
mod wasm;
#[cfg(not(target_family = "wasm"))]
mod webrtc;
#[cfg(not(target_family = "wasm"))]
mod webrtc_framed;

#[cfg(not(target_family = "wasm"))]
pub(crate) use native::*;
#[cfg(all(test, not(target_family = "wasm")))]
pub(crate) use quic::loopback;
#[cfg(not(target_family = "wasm"))]
pub(crate) use quic::LinkDemux;
#[cfg(not(target_family = "wasm"))]
pub use quic::QuicUdpSocketConnector;
#[cfg(not(target_family = "wasm"))]
pub use raw::RawUdpSocketConnector;
#[cfg(not(target_family = "wasm"))]
pub use webrtc::RtcDatagrams;

#[cfg(target_family = "wasm")]
pub(crate) use wasm::*;

#[cfg(all(test, not(target_family = "wasm")))]
mod conformance_tests;
