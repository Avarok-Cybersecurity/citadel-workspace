//! A route through a volunteer's tunnel (docs/plans/vpn/08-relay-and-paths.md, "On a volunteer's
//! route"). Its datagrams ride the route's inner QUIC connection, except a VPN packet: that goes
//! in a tunnel frame of its own on `CHANNEL_TUNNEL_VPN`, on the route's tunnel id, so the
//! volunteer sees the tag and applies its VPN relay gate. A VPN packet never enters the inner
//! connection, whose bytes the volunteer cannot read.
//!
//! The receiver checks the carrier both ways and counts what it drops: a VPN packet that came
//! inside the inner connection walked past the volunteer's gate, and anything else on the VPN
//! channel would dodge the ordinary limits a call is held to.

use super::quic::{QuicUdpRecvHalf, QuicUdpSendHalf};
use super::{DatagramCitadelSocket, QuicUdpSocketConnector};
use crate::proto::packet_processor::udp_packet::tagged_vpn;
use bytes::{Bytes, BytesMut};
use citadel_io::tokio::sync::mpsc;
use citadel_io::{error, ErrorCode, NetworkError};
use citadel_types::proto::volunteer::frame::{encode_tunnel_on, CHANNEL_TUNNEL_VPN};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{Sink, Stream};
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};

/// Where this end's VPN frames leave: its leg to the volunteer.
pub(crate) trait VpnOutlet: Send + Sync + std::fmt::Debug {
    fn send(&self, frame: Bytes) -> std::io::Result<()>;
    /// Bytes the leg holds unsent now, and the most it holds; `None` while there is no leg.
    fn backlog(&self) -> Option<(usize, usize)>;
}

/// This end of a volunteer route's VPN channel.
pub(crate) struct VpnChannelEnd {
    pub(crate) tid: u32,
    pub(crate) outlet: Arc<dyn VpnOutlet>,
    /// The VPN channel's frames as they arrive, their header removed.
    pub(crate) inbound: mpsc::Receiver<Bytes>,
    /// The route's agreed inner MTU: no larger VPN packet leaves.
    pub(crate) mtu: usize,
}

/// What this end dropped of a volunteer route's VPN traffic, by reason.
#[derive(Debug, Default)]
pub(crate) struct VpnCarrierDrops {
    /// A VPN packet that arrived inside the inner connection.
    pub(crate) inside_inner: AtomicU64,
    /// A packet on the VPN channel that is not a VPN packet.
    pub(crate) not_vpn: AtomicU64,
    /// A VPN packet with no VPN channel to leave on: the route was made with an older end or
    /// volunteer, which the gate refuses VPN for, so none reaches here.
    pub(crate) no_channel: AtomicU64,
    /// A VPN packet shed because the leg was past half full or gone: the route's own connection
    /// shares the leg and comes first.
    pub(crate) shed: AtomicU64,
}

fn count(counter: &AtomicU64) {
    counter.fetch_add(1, Ordering::Relaxed);
}

pub struct VolunteerDatagrams {
    quic: QuicUdpSocketConnector,
    vpn: Option<VpnChannelEnd>,
    drops: Arc<VpnCarrierDrops>,
}

impl VolunteerDatagrams {
    /// `quic`, the inner connection's datagrams, and the route's VPN channel when it has one.
    pub(crate) fn new(
        quic: QuicUdpSocketConnector,
        vpn: Option<VpnChannelEnd>,
        drops: Arc<VpnCarrierDrops>,
    ) -> Self {
        Self { quic, vpn, drops }
    }
}

impl DatagramCitadelSocket for VolunteerDatagrams {
    type Sender = VolunteerDatagramSink;
    type Receiver = VolunteerDatagramStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        let addr = self.quic.peer_addr().receive_address;
        let (quic_tx, quic_rx) = self.quic.into_split();
        let (out, inbound) = match self.vpn {
            Some(end) => {
                let out = VpnOut {
                    tid: end.tid,
                    outlet: end.outlet,
                    mtu: end.mtu,
                };
                (Some(out), Some(end.inbound))
            }
            None => (None, None),
        };
        let sink = VolunteerDatagramSink {
            quic: quic_tx,
            vpn: out,
            drops: self.drops.clone(),
        };
        let stream = VolunteerDatagramStream {
            quic: quic_rx,
            vpn: inbound,
            addr,
            vpn_first: false,
            drops: self.drops,
        };
        (sink, stream)
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.quic.local_addr()
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        self.quic.peer_addr()
    }

    /// The inner connection's, which is below the route's agreed MTU: what the session sizes its
    /// datagrams by never exceeds the VPN channel's ceiling.
    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        self.quic.max_datagram_len()
    }

    fn needs_manual_ka(&self) -> bool {
        self.quic.needs_manual_ka()
    }
}

struct VpnOut {
    tid: u32,
    outlet: Arc<dyn VpnOutlet>,
    mtu: usize,
}

impl VpnOut {
    fn send(&self, packet: Bytes, drops: &VpnCarrierDrops) -> Result<(), NetworkError> {
        if packet.len() > self.mtu {
            return Err(error!(
                ErrorCode::UdpDatagramTooLarge,
                packet.len(),
                self.mtu
            ));
        }
        let room = self.outlet.backlog();
        if !room.is_some_and(|(held, most)| held * 2 <= most) {
            count(&drops.shed);
            return Ok(());
        }
        let mut frame = Vec::new();
        encode_tunnel_on(CHANNEL_TUNNEL_VPN, self.tid, &packet, &mut frame);
        if self.outlet.send(frame.into()).is_err() {
            count(&drops.shed);
        }
        Ok(())
    }
}

pub struct VolunteerDatagramSink {
    quic: QuicUdpSendHalf,
    vpn: Option<VpnOut>,
    drops: Arc<VpnCarrierDrops>,
}

impl Sink<Bytes> for VolunteerDatagramSink {
    type Error = NetworkError;

    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.quic).poll_ready(cx)
    }

    fn start_send(mut self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        if !tagged_vpn(&item) {
            return Pin::new(&mut self.quic).start_send(item);
        }
        match &self.vpn {
            Some(out) => out.send(item, &self.drops),
            None => {
                count(&self.drops.no_channel);
                Ok(())
            }
        }
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.quic).poll_flush(cx)
    }

    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.quic).poll_close(cx)
    }
}

pub struct VolunteerDatagramStream {
    quic: QuicUdpRecvHalf,
    vpn: Option<mpsc::Receiver<Bytes>>,
    addr: SocketAddr,
    /// Which carrier is read first, alternated so neither starves the other.
    vpn_first: bool,
    drops: Arc<VpnCarrierDrops>,
}

type Item = Result<(BytesMut, SocketAddr), std::io::Error>;

impl VolunteerDatagramStream {
    /// The VPN channel's next VPN packet; `Pending` once it has nothing ready.
    fn poll_vpn(&mut self, cx: &mut Context<'_>) -> Poll<Item> {
        while let Some(inbound) = self.vpn.as_mut() {
            match inbound.poll_recv(cx) {
                Poll::Ready(Some(packet)) if tagged_vpn(&packet) => {
                    return Poll::Ready(Ok((BytesMut::from(&packet[..]), self.addr)));
                }
                Poll::Ready(Some(_)) => count(&self.drops.not_vpn),
                // The tunnel end is gone; the inner connection's end ends the stream.
                Poll::Ready(None) => self.vpn = None,
                Poll::Pending => break,
            }
        }
        Poll::Pending
    }

    /// The inner connection's next packet that is not a VPN packet.
    fn poll_quic(&mut self, cx: &mut Context<'_>) -> Poll<Option<Item>> {
        loop {
            match Pin::new(&mut self.quic).poll_next(cx) {
                Poll::Ready(Some(Ok((packet, _)))) if tagged_vpn(&packet) => {
                    count(&self.drops.inside_inner)
                }
                other => return other,
            }
        }
    }
}

impl Stream for VolunteerDatagramStream {
    type Item = Item;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.vpn_first = !self.vpn_first;
        if self.vpn_first {
            if let Poll::Ready(item) = self.poll_vpn(cx) {
                return Poll::Ready(Some(item));
            }
            return self.poll_quic(cx);
        }
        match self.poll_quic(cx) {
            Poll::Pending => self.poll_vpn(cx).map(Some),
            ready => ready,
        }
    }
}

#[cfg(test)]
#[path = "volunteer_tests.rs"]
mod tests;
