//! The in-memory ends the shell's tests run against.

use super::*;
use crate::kernel::vpn::tunnel::core::Asked;
use crate::kernel::vpn::tunnel::ports::{Carried, NotTaken};
use bytes::BytesMut;
use citadel_sdk::vpn::citadel_vpn::{
    ClientChoices, Frame, Grant, IpNet, OnAgentGone, Packet, SendThrough, Want,
};
use citadel_sdk::vpn::Budget;
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::Sink;
use std::io;
use std::net::Ipv4Addr;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

pub(super) const EXIT: u64 = 9;
pub(super) const ME: [u8; 4] = [10, 77, 0, 5];
pub(super) const SITE: [u8; 4] = [93, 184, 216, 34];
pub(super) const WAIT: Duration = Duration::from_secs(5);

#[derive(Clone)]
pub(super) struct MemSink(UnboundedSender<Packet>);

impl Budget for MemSink {
    fn budget(&self) -> Result<usize, citadel_sdk::types::proto::vpn::VpnPathRefusal> {
        Ok(1200)
    }
}

/// An unbounded channel always has room.
impl citadel_sdk::vpn::Room for MemSink {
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
        self.0
            .unbounded_send(item)
            .map_err(|_| io::Error::from(io::ErrorKind::BrokenPipe))
    }
    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

pub(super) type Source = UnboundedReceiver<io::Result<Packet>>;

/// The far ends a test holds: what it sends in, and what came out.
pub(super) struct Far {
    pub(super) send: UnboundedSender<io::Result<Packet>>,
    pub(super) came: UnboundedReceiver<Packet>,
}

pub(super) fn pair() -> ((Source, MemSink), Far) {
    let (send, source) = unbounded();
    let (out, came) = unbounded();
    ((source, MemSink(out)), Far { send, came })
}

/// The connection to the exit the session holds now, if any: the test makes each.
#[derive(Clone, Default)]
pub(super) struct Current(pub(super) Arc<Mutex<Option<(Source, MemSink)>>>);

impl Current {
    /// The session's new connection, and its far end.
    pub(super) fn connects(&self) -> Far {
        let (citadel, exit) = pair();
        *self.0.lock() = Some(citadel);
        exit
    }
}

impl CitadelEnds for Current {
    type Source = Source;
    type Sink = MemSink;
    type Want = NeverCarried;
    fn take(&mut self, server: u64) -> Result<(Source, MemSink), NotTaken> {
        assert_eq!(server, EXIT);
        self.0.lock().take().ok_or(NotTaken::NotYet)
    }
    fn want(_: &MemSink) -> NeverCarried {
        NeverCarried
    }
}

/// A want whose path never comes to carry VPN: every wait keeps its delay.
pub(super) struct NeverCarried;

impl Carried for NeverCarried {
    fn carried(&mut self) -> futures::future::BoxFuture<'_, ()> {
        Box::pin(std::future::pending())
    }
}

pub(super) fn grant() -> Grant {
    Grant {
        v4: Some((Ipv4Addr::from(ME), 16)),
        v6: None,
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        routes: vec![IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap()],
        mtu: 1280,
        round: 0,
        records: citadel_sdk::vpn::citadel_vpn::Records::Counts,
    }
}

pub(super) fn v4(src: [u8; 4], dst: [u8; 4]) -> Packet {
    let mut p = [0u8; 40];
    p[0] = 0x45;
    p[3] = 40;
    p[12..16].copy_from_slice(&src);
    p[16..20].copy_from_slice(&dst);
    Packet(BytesMut::from(&p[..]))
}

pub(super) fn frame(f: &Frame) -> io::Result<Packet> {
    Ok(Packet(BytesMut::from(&f.encode()[..])))
}

pub(super) fn unframe(p: Packet) -> Frame {
    Frame::decode(p.0.freeze()).expect("a frame")
}

pub(super) fn asked(block_when_dropped: bool) -> Asked {
    Asked {
        want: Want::Everything,
        choices: ClientChoices {
            send_through: SendThrough::All,
            local_network: true,
            on_agent_gone: OnAgentGone::Hold,
            accept_overlap: false,
        },
        block_when_dropped,
    }
}
