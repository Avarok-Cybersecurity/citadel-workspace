//! `get_vpn_packets` (docs/plans/vpn/02-pipelines.md §2.1): a connection's VPN-tagged datagrams
//! as a [`PacketSource`], and a [`PacketSink`] that sends with the tag. Each `Packet` on this end
//! holds one encoded VPN frame, not an IP packet.

use bytes::BytesMut;
use citadel_proto::prelude::{Ratchet, SecBuffer, UdpChannel, VpnSender, VpnWant};
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_vpn::Packet;
use futures::future::BoxFuture;
use futures::{Sink, Stream};
use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};

/// The largest frame an end takes now, or why its path may not carry VPN traffic at all. Read
/// before every packet: a path change takes effect on the next one (04 §4.5, 08 §8.3).
pub trait Budget {
    fn budget(&self) -> Result<usize, VpnPathRefusal>;
}

/// An end that can want VPN carried on its connection until the guard drops (08 §8.3): while a
/// tunnel holds the want, a route on a relay that may not carry VPN is made again on one of ours.
pub trait Wants {
    fn want(&self) -> VpnWant;
}

/// Returns once the link takes another datagram soon after it is sent (04 §4.8), or at once if
/// the link is over. `read` waits on it before it takes the next packet off the device, so a link
/// that cannot keep up backs the device's own queue up instead of dropping what it read. Never
/// part of the sink's readiness: `exec` shares one sink across clients and waits on none of them.
pub trait Room {
    fn room(&self) -> BoxFuture<'static, ()>;
}

/// The VPN datagrams of `channel`: the source of what arrived tagged and the tagged sink. `None`
/// once taken. Take them before splitting the channel.
pub fn get_vpn_packets<R: Ratchet>(
    channel: &mut UdpChannel<R>,
) -> Option<(VpnPacketSource, VpnPacketSink)> {
    let datagrams = channel.take_vpn_datagrams()?;
    Some((
        VpnPacketSource(datagrams.inbound),
        VpnPacketSink(datagrams.outbound),
    ))
}

pub struct VpnPacketSource(citadel_io::tokio::sync::mpsc::UnboundedReceiver<SecBuffer>);

impl Stream for VpnPacketSource {
    type Item = io::Result<Packet>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.0
            .poll_recv(cx)
            .map(|datagram| datagram.map(|d| Ok(Packet(BytesMut::from(d.as_ref())))))
    }
}

#[derive(Clone, Debug)]
pub struct VpnPacketSink(VpnSender);

impl Wants for VpnPacketSink {
    fn want(&self) -> VpnWant {
        self.0.want()
    }
}

impl Room for VpnPacketSink {
    fn room(&self) -> BoxFuture<'static, ()> {
        let sender = self.0.clone();
        // A channel that is over has no room to wait for; the send that follows reports it.
        Box::pin(async move {
            let _over = sender.room().await;
        })
    }
}

impl Budget for VpnPacketSink {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        self.0.budget()
    }
}

impl Sink<Packet> for VpnPacketSink {
    type Error = io::Error;

    /// Always ready: the datagram queue drops its oldest when full, as a lossy path should.
    fn poll_ready(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        self.0.send(item.0).map_err(io::Error::other)
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}
