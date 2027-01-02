//! UDP Internal Interface
//!
//! Provides the internal interface for UDP communication in the Citadel Protocol.
//! Trait definitions are available on all platforms. Concrete transports: QUIC unreliable
//! datagrams (`quic`), a hole-punched raw socket (`raw`), an unordered WebRTC channel (`webrtc`)
//! and a WebTransport session's datagrams (`webtransport`) on native; the browser's own WebRTC
//! channel (`wasm`) and WebTransport datagrams (`wasm_wt`) there.

use crate::error::NetworkError;
use crate::macros::ContextRequirements;
use bytes::{Bytes, BytesMut};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{Sink, SinkExt, Stream};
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
    ///
    /// Here as for one that waits: a transport that keeps its order, or never makes one wait, has
    /// nothing to overtake.
    fn poll_paced_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        self.poll_ready_unpin(cx)
    }

    /// Sends one, after [`Self::poll_paced_ready`] said it may go.
    fn send_paced(&mut self, item: Bytes) -> Result<(), NetworkError> {
        self.start_send_unpin(item)
    }

    /// The link's round trip of late, with whatever waits on the way in it. `None` from a
    /// transport that cannot tell, or that already takes less when it grows.
    fn round_trip(&self) -> Option<Duration> {
        None
    }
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

mod browser_datagrams;
mod stream_carried;
#[cfg(test)]
pub(crate) use browser_datagrams::WT_DATAGRAM_ENGINES;
pub use browser_datagrams::{
    engine_of, engine_takes_wt_datagrams, BrowserEngine, BROWSER_DATAGRAM_BUDGET,
};
pub(crate) use stream_carried::StreamCarried;
#[cfg(not(target_family = "wasm"))]
mod native;
#[cfg(not(target_family = "wasm"))]
mod pair;
#[cfg(not(target_family = "wasm"))]
mod quic;
#[cfg(not(target_family = "wasm"))]
mod raw;
#[cfg(not(target_family = "wasm"))]
mod volunteer;
#[cfg(target_family = "wasm")]
mod wasm;
#[cfg(target_family = "wasm")]
mod wasm_wt;
#[cfg(not(target_family = "wasm"))]
mod webrtc;
#[cfg(not(target_family = "wasm"))]
mod webrtc_framed;
#[cfg(not(target_family = "wasm"))]
mod webtransport;

#[cfg(not(target_family = "wasm"))]
pub(crate) use native::*;
#[cfg(not(target_family = "wasm"))]
pub use pair::PairDatagrams;
#[cfg(all(test, not(target_family = "wasm")))]
pub(crate) use quic::loopback;
#[cfg(not(target_family = "wasm"))]
pub(crate) use quic::LinkDemux;
#[cfg(not(target_family = "wasm"))]
pub use quic::QuicUdpSocketConnector;
#[cfg(not(target_family = "wasm"))]
pub use raw::RawUdpSocketConnector;
#[cfg(not(target_family = "wasm"))]
pub use volunteer::VolunteerDatagrams;
#[cfg(all(not(target_family = "wasm"), feature = "vpn"))]
pub(crate) use volunteer::VpnOutlet;
#[cfg(not(target_family = "wasm"))]
pub(crate) use volunteer::{VpnCarrierDrops, VpnChannelEnd};
#[cfg(not(target_family = "wasm"))]
pub use webrtc::RtcDatagrams;
#[cfg(not(target_family = "wasm"))]
pub use webtransport::WtDatagrams;
/// The datagrams of the WebTransport session a stream runs on, before they become a
/// `UdpSplittableTypes::WebTransport` (held by the session until the pre-connect takes them).
#[cfg(not(target_family = "wasm"))]
pub type SessionDatagrams = WtDatagrams;
#[cfg(target_family = "wasm")]
pub type SessionDatagrams = wasm_wt::WasmWtDatagrams;
#[cfg(target_family = "wasm")]
pub(crate) use wasm_wt::WasmWtDatagrams;

#[cfg(target_family = "wasm")]
pub(crate) use wasm::*;

#[cfg(all(test, not(target_family = "wasm")))]
mod conformance_tests;
#[cfg(all(test, not(target_family = "wasm")))]
mod webtransport_tests;
