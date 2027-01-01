//! The only stand-ins of the VPN tests (02 §2.3): an in-memory packet source and sink, and IP
//! packets with real headers.

use super::link::{Budget, Room};
use super::wishes::Wishes;
use bytes::BytesMut;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_vpn::{Ask, Frame, Packet, RecordsChoice, Want, Wish};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::Sink;
use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};

/// What a member asks that made no choice about records.
pub(super) const ASK: Ask = Ask {
    want: Want::Everything,
    records: RecordsChoice::ServerSetting,
    round: 0,
};

/// That member, who agreed to no records.
pub(super) fn wishes() -> Wishes {
    Wishes::always(Wish {
        ask: ASK,
        agreed: None,
    })
}

pub(super) type Source = UnboundedReceiver<io::Result<Packet>>;

/// A sink whose packets come out of the paired receiver, with a settable budget, or a path that
/// refuses VPN traffic.
pub(super) struct MemSink {
    pub(super) tx: UnboundedSender<Packet>,
    pub(super) budget: Result<usize, VpnPathRefusal>,
}

impl Budget for MemSink {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        self.budget
    }
}

/// An unbounded channel always has room.
impl Room for MemSink {
    fn room(&self) -> futures::future::BoxFuture<'static, ()> {
        Box::pin(std::future::ready(()))
    }
}

impl Sink<Packet> for MemSink {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        self.tx.unbounded_send(item).map_err(io::Error::other)
    }
    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

pub(super) fn sink(budget: usize) -> (MemSink, UnboundedReceiver<Packet>) {
    let (tx, rx) = unbounded();
    (
        MemSink {
            tx,
            budget: Ok(budget),
        },
        rx,
    )
}

pub(super) fn source() -> (UnboundedSender<io::Result<Packet>>, Source) {
    unbounded()
}

/// A v4 packet of `len` bytes from `src` to `dst`, its payload numbered so a split is visible.
pub(super) fn v4(src: [u8; 4], dst: [u8; 4], len: usize) -> Packet {
    let mut p = vec![0u8; len.max(20)];
    p[0] = 0x45;
    p[12..16].copy_from_slice(&src);
    p[16..20].copy_from_slice(&dst);
    for (i, b) in p.iter_mut().enumerate().skip(20) {
        *b = i as u8;
    }
    Packet(BytesMut::from(&p[..]))
}

/// An empty v6 packet from `src` to `dst`.
pub(super) fn v6(src: &str, dst: &str) -> Packet {
    let mut p = [0u8; 40];
    p[0] = 0x60;
    for (at, addr) in [(8, src), (24, dst)] {
        let addr: std::net::Ipv6Addr = addr.parse().unwrap();
        p[at..at + 16].copy_from_slice(&addr.octets());
    }
    Packet(BytesMut::from(&p[..]))
}

pub(super) fn framed(frame: &Frame) -> io::Result<Packet> {
    Ok(Packet(BytesMut::from(&frame.encode()[..])))
}

pub(super) fn unframe(packet: Packet) -> Frame {
    Frame::decode(packet.0.freeze()).expect("a frame")
}

/// A sink on a connection that never takes another packet.
pub(super) struct Stuck;

impl Budget for Stuck {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        Ok(1200)
    }
}

impl Sink<Packet> for Stuck {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Pending
    }
    fn start_send(self: Pin<&mut Self>, _: Packet) -> io::Result<()> {
        unreachable!("it was never ready")
    }
    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Pending
    }
    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Pending
    }
}
