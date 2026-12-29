//! A native node's datagrams over the unordered, zero-retransmit channel of a WebRTC connection.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

use bytes::{Bytes, BytesMut};
use citadel_io::tokio::sync::mpsc;
use citadel_io::tokio_util::sync::PollSender;
use citadel_types::proto::volunteer::frame::on_udp_channel;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use citadel_wire::udp_traversal::webrtc::RtcChannel;
use futures::{Sink, Stream};

use super::{DatagramCitadelSocket, UdpSink};
use crate::error::NetworkError;

/// The address reported for a WebRTC channel, whose real ones ICE owns and may change.
pub(super) const NO_ADDR: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0);

pub struct RtcDatagrams {
    pub(super) channel: RtcChannel,
    /// Each datagram sent carries the UDP channel byte (`webrtc_framed`); off below the gate.
    pub(super) framed: bool,
}

impl RtcDatagrams {
    pub(crate) fn new(channel: RtcChannel) -> Self {
        Self {
            channel,
            framed: false,
        }
    }
}

impl DatagramCitadelSocket for RtcDatagrams {
    type Sender = RtcDatagramSink;
    type Receiver = RtcDatagramStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        let RtcChannel {
            sender,
            paced,
            messages,
        } = self.channel;
        (
            RtcDatagramSink {
                sender: PollSender::new(sender),
                paced: PollSender::new(paced),
                framed: self.framed,
            },
            RtcDatagramStream(messages),
        )
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        Ok(NO_ADDR)
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        TargettedSocketAddr::new_invariant(NO_ADDR)
    }

    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        Ok(crate::proto::peer::webrtc_path::end::DATAGRAM_LEN - usize::from(self.framed))
    }

    /// ICE keeps its own path alive.
    fn needs_manual_ka(&self) -> bool {
        false
    }
}

pub struct RtcDatagramSink {
    sender: PollSender<Vec<u8>>,
    paced: PollSender<Vec<u8>>,
    framed: bool,
}

impl RtcDatagramSink {
    fn datagram(&self, item: Bytes) -> Vec<u8> {
        match self.framed {
            true => on_udp_channel(&item),
            false => item.into(),
        }
    }
}

fn closed<E>(_: E) -> NetworkError {
    NetworkError::msg("the WebRTC datagram channel closed")
}

impl Sink<Bytes> for RtcDatagramSink {
    type Error = NetworkError;

    /// Ready once the link takes another datagram.
    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        self.get_mut().sender.poll_reserve(cx).map_err(closed)
    }

    fn start_send(self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        let this = self.get_mut();
        let datagram = this.datagram(item);
        this.sender.send_item(datagram).map_err(closed)
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

impl UdpSink for RtcDatagramSink {
    fn poll_paced_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), NetworkError>> {
        self.paced.poll_reserve(cx).map_err(closed)
    }

    fn send_paced(&mut self, item: Bytes) -> Result<(), NetworkError> {
        let datagram = self.datagram(item);
        self.paced.send_item(datagram).map_err(closed)
    }

    /// The connection's own window follows it.
    fn round_trip(&self) -> Option<Duration> {
        None
    }
}

pub struct RtcDatagramStream(mpsc::Receiver<Vec<u8>>);

impl Stream for RtcDatagramStream {
    type Item = Result<(BytesMut, SocketAddr), std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.0
            .poll_recv(cx)
            // A `Vec` becomes a `BytesMut` without a copy.
            .map(|message| message.map(|bytes| Ok((BytesMut::from(Bytes::from(bytes)), NO_ADDR))))
    }
}
