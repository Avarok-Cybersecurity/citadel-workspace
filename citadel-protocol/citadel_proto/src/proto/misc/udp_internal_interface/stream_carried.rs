//! The reliable stream as a datagram channel's carrier: each sealed datagram goes on the session's
//! primary stream as it is, a frame of its own, and the other end hands it to the same channel
//! its datagrams reach (`packet_processor::raw_primary_packet`). Used only when both ends agreed
//! to it in the pre-connect, while a heal has left a C2S channel with no datagram transport
//! (`misc::udp_replant`). Ordered and lossless, as the stream is; every frame is journaled across
//! cuts like any other.
//!
//! Nothing arrives on its receiver: what the other end carries this way comes in on the stream.

use super::DatagramCitadelSocket;
use crate::proto::misc::udp_internal_interface::UdpSink;
use crate::proto::outbound_sender::OutboundPrimaryStreamSender;
use bytes::{Bytes, BytesMut};
use citadel_io::{error, ErrorCode, NetworkError};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::Sink;
use std::net::SocketAddr;
use std::pin::Pin;
use std::task::{Context, Poll};

/// The largest datagram the stream carries: the most a UDP datagram can be, so a channel made for
/// any transport fits.
pub const STREAM_CARRIED_MAX: usize = 65_507;

pub struct StreamCarried {
    stream: OutboundPrimaryStreamSender,
    local: SocketAddr,
    peer: SocketAddr,
}

impl StreamCarried {
    pub(crate) fn new(
        stream: OutboundPrimaryStreamSender,
        local: SocketAddr,
        peer: SocketAddr,
    ) -> Self {
        Self {
            stream,
            local,
            peer,
        }
    }
}

pub struct StreamCarriedSink(OutboundPrimaryStreamSender);

pub type StreamCarriedReceiver =
    futures::stream::Pending<Result<(BytesMut, SocketAddr), std::io::Error>>;

impl DatagramCitadelSocket for StreamCarried {
    type Sender = StreamCarriedSink;
    type Receiver = StreamCarriedReceiver;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        (StreamCarriedSink(self.stream), futures::stream::pending())
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        Ok(self.local)
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        TargettedSocketAddr::new_invariant(self.peer)
    }

    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        Ok(STREAM_CARRIED_MAX)
    }

    fn needs_manual_ka(&self) -> bool {
        false
    }
}

impl Sink<Bytes> for StreamCarriedSink {
    type Error = NetworkError;

    fn poll_ready(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn start_send(self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        self.0
            .unbounded_send(BytesMut::from(&item[..]))
            .map_err(|_| error!(ErrorCode::SessionPrimaryStreamClosed))
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

/// The stream keeps its order: nothing overtakes in it.
impl UdpSink for StreamCarriedSink {}
