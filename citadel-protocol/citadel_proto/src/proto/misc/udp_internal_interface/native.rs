//! Native `UdpSplittableTypes`: QUIC datagrams, a raw hole-punched socket, a WebRTC channel or a
//! WebTransport session's datagrams or a datagram pair seat, each a [`DatagramCitadelSocket`], and the enum one too.

use super::pair::PairDatagrams;
use super::quic::QuicUdpSocketConnector;
use super::raw::RawUdpSocketConnector;
use super::stream_carried::StreamCarried;
use super::volunteer::VolunteerDatagrams;
use super::webrtc::RtcDatagrams;
use super::webtransport::WtDatagrams;
use super::{DatagramCitadelSocket, UdpSink, UdpStream};
use crate::functional::PairMap;
use citadel_io::NetworkError;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use std::net::SocketAddr;

// `pub` (not `pub(crate)`) because it is exposed through the public `PlatformOps` trait's
// method signatures; rustc 1.83+ rejects leaking a crate-private type through a public trait
// (E0446). The variant payload structs are likewise `pub` but keep their fields private.
pub enum UdpSplittableTypes {
    Quic(QuicUdpSocketConnector),
    Raw(RawUdpSocketConnector),
    WebRtc(RtcDatagrams),
    WebTransport(WtDatagrams),
    /// A datagram pair seat on one of our relays' edges: a peer channel through our relay.
    Pair(PairDatagrams),
    /// The reliable stream, while a heal has left a C2S channel no datagram transport.
    Stream(StreamCarried),
    /// A route through a volunteer's tunnel: its inner connection, and its VPN channel.
    Volunteer(VolunteerDatagrams),
}

/// Runs `$body` with `$socket` bound to whichever transport `$this` holds.
macro_rules! each {
    ($this:expr, $socket:ident => $body:expr) => {
        match $this {
            UdpSplittableTypes::Quic($socket) => $body,
            UdpSplittableTypes::Raw($socket) => $body,
            UdpSplittableTypes::WebRtc($socket) => $body,
            UdpSplittableTypes::WebTransport($socket) => $body,
            UdpSplittableTypes::Pair($socket) => $body,
            UdpSplittableTypes::Stream($socket) => $body,
            UdpSplittableTypes::Volunteer($socket) => $body,
        }
    };
}

impl DatagramCitadelSocket for UdpSplittableTypes {
    type Sender = Box<dyn UdpSink>;
    type Receiver = Box<dyn UdpStream>;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        each!(self, socket => socket
            .into_split()
            .map_left(|sender| Box::new(sender) as _)
            .map_right(|receiver| Box::new(receiver) as _))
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
