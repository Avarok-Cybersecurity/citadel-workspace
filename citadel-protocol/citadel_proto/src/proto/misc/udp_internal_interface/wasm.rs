//! WASM `UdpSplittableTypes`: an unordered, zero-retransmit WebRTC DataChannel (the browser
//! equivalent of UDP datagrams).

use super::{DatagramCitadelSocket, UdpSink, UdpStream};
use crate::proto::misc::wasm_rtc_host::{RtcChannel, RtcChannelEvent, RtcChannelSender};
use crate::proto::peer::webrtc_path::end::DATAGRAM_LEN;
use bytes::{Bytes, BytesMut};
use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
use citadel_io::NetworkError;
use citadel_types::proto::volunteer::frame::on_udp_channel;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{Sink, Stream};
use std::net::SocketAddr;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll};
use std::time::Duration;

// `pub` for the same reason as the native variant: it is surfaced by the public `PlatformOps`
// trait and a crate-private type cannot leak through a public interface (E0446).
pub enum UdpSplittableTypes {
    WebRtc(WebRtcDataChannelConnector),
    WebTransport(super::wasm_wt::WasmWtDatagrams),
    /// The reliable stream, while a heal has left a C2S channel no datagram transport.
    Stream(super::stream_carried::StreamCarried),
}

/// Runs `$body` with `$socket` bound to whichever transport `$this` holds.
macro_rules! each {
    ($this:expr, $socket:ident => $body:expr) => {
        match $this {
            UdpSplittableTypes::WebRtc($socket) => $body,
            UdpSplittableTypes::WebTransport($socket) => $body,
            UdpSplittableTypes::Stream($socket) => $body,
        }
    };
}

impl DatagramCitadelSocket for UdpSplittableTypes {
    type Sender = Box<dyn UdpSink>;
    type Receiver = Box<dyn UdpStream>;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        each!(self, socket => {
            let (sink, stream) = socket.into_split();
            (Box::new(sink) as _, Box::new(stream) as _)
        })
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        each!(self, socket => socket.local_addr())
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        each!(self, socket => socket.peer_addr())
    }

    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        each!(self, socket => socket.max_datagram_len())
    }

    fn needs_manual_ka(&self) -> bool {
        each!(self, socket => socket.needs_manual_ka())
    }
}

/// An unordered, zero-retransmit WebRTC channel (the browser equivalent of UDP datagrams), over
/// whichever `RtcHost` opened it.
pub struct WebRtcDataChannelConnector {
    sink: DataChannelSink,
    stream: DataChannelStream,
    local_addr: SocketAddr,
    peer_addr: TargettedSocketAddr,
}

// SAFETY: WASM is single-threaded; the channel's handles are !Send but can never
// actually cross threads.
#[allow(unsafe_code)]
unsafe impl Send for WebRtcDataChannelConnector {}
#[allow(unsafe_code)]
unsafe impl Sync for WebRtcDataChannelConnector {}

impl WebRtcDataChannelConnector {
    /// Create from an open channel (see `RtcPeer::open_channel`).
    pub fn new(
        channel: RtcChannel,
        local_addr: SocketAddr,
        peer_addr: TargettedSocketAddr,
    ) -> Self {
        Self {
            sink: DataChannelSink {
                sender: channel.sender.clone(),
                framed: false,
            },
            stream: DataChannelStream {
                events: channel.events,
                peer_addr: peer_addr.send_address,
                ended: false,
                _sender: channel.sender,
            },
            local_addr,
            peer_addr,
        }
    }
}

impl DatagramCitadelSocket for WebRtcDataChannelConnector {
    type Sender = DataChannelSink;
    type Receiver = DataChannelStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        (self.sink, self.stream)
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        Ok(self.local_addr)
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        self.peer_addr
    }

    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        Ok(DATAGRAM_LEN - usize::from(self.sink.framed))
    }

    /// ICE keeps its own path alive.
    fn needs_manual_ka(&self) -> bool {
        false
    }
}

pub struct DataChannelSink {
    sender: Rc<dyn RtcChannelSender>,
    /// Each datagram sent carries the UDP channel byte (`wasm_framed`); off below the gate.
    framed: bool,
}

// SAFETY: WASM is single-threaded.
#[allow(unsafe_code)]
unsafe impl Send for DataChannelSink {}
#[allow(unsafe_code)]
unsafe impl Sync for DataChannelSink {}

impl DataChannelSink {
    fn give(&self, item: &Bytes) -> Result<(), NetworkError> {
        let sent = match self.framed {
            true => self.sender.send(&on_udp_channel(item)),
            false => self.sender.send(item),
        };
        sent.map_err(|e| NetworkError::generic(e.to_string()))
    }
}

impl UdpSink for DataChannelSink {
    fn poll_paced_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        self.sender.poll_paced_ready(cx).map(Ok)
    }

    fn send_paced(&mut self, item: Bytes) -> Result<(), NetworkError> {
        self.give(&item)
    }

    fn round_trip(&self) -> Option<Duration> {
        self.sender.round_trip()
    }
}

pub struct DataChannelStream {
    events: UnboundedReceiver<RtcChannelEvent>,
    peer_addr: SocketAddr,
    ended: bool,
    /// The channel stays open while either half lives.
    _sender: Rc<dyn RtcChannelSender>,
}

// SAFETY: WASM is single-threaded.
#[allow(unsafe_code)]
unsafe impl Send for DataChannelStream {}
#[allow(unsafe_code)]
unsafe impl Sync for DataChannelStream {}

impl Sink<Bytes> for DataChannelSink {
    type Error = NetworkError;

    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        self.sender.poll_ready(cx).map(Ok)
    }

    fn start_send(self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        self.give(&item)
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        self.sender.close();
        Poll::Ready(Ok(()))
    }
}

impl Stream for DataChannelStream {
    type Item = Result<(BytesMut, SocketAddr), std::io::Error>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        if this.ended {
            return Poll::Ready(None);
        }
        match this.events.poll_recv(cx) {
            Poll::Pending => Poll::Pending,
            Poll::Ready(Some(RtcChannelEvent::Message(data))) => {
                // A `Vec` becomes a `BytesMut` without a copy.
                Poll::Ready(Some(Ok((
                    BytesMut::from(Bytes::from(data)),
                    this.peer_addr,
                ))))
            }
            Poll::Ready(Some(RtcChannelEvent::Error(err))) => {
                this.ended = true;
                Poll::Ready(Some(Err(std::io::Error::other(err))))
            }
            Poll::Ready(Some(RtcChannelEvent::Closed)) | Poll::Ready(None) => {
                this.ended = true;
                Poll::Ready(None)
            }
        }
    }
}

#[path = "wasm_framed.rs"]
mod framed;
