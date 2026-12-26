//! The in-memory ends and the recording helper the shell's tests run against.

use super::*;
use crate::kernel::vpn::protection::Protection;
use crate::kernel::vpn::tunnel::ports::{Carried, Device, NotTaken};
use bytes::BytesMut;
use citadel_sdk::vpn::citadel_vpn::{Frame, IpNet, Packet, Plan};
use citadel_sdk::vpn::Budget;
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::Sink;
use std::io;
use std::net::{IpAddr, Ipv4Addr};
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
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

/// One connection to the exit; the test gets its far end.
pub(super) struct OneExit(pub(super) Option<(Source, MemSink)>);

impl CitadelEnds for OneExit {
    type Source = Source;
    type Sink = MemSink;
    type Want = NeverCarried;
    fn take(&mut self, server: u64) -> Result<(Source, MemSink), NotTaken> {
        assert_eq!(server, EXIT);
        self.0.take().ok_or(NotTaken::NotYet)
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

#[derive(Debug, PartialEq)]
pub(super) enum Call {
    Apply {
        hold_limit_secs: u32,
        carriers: Vec<IpAddr>,
    },
    Stop,
}

/// Records each call; the device it opens is the test's far end.
pub(super) struct Recorder {
    pub(super) calls: UnboundedSender<Call>,
    pub(super) device: Option<(Source, MemSink)>,
}

impl Helper for Recorder {
    fn apply(
        &mut self,
        _: &Plan,
        carriers: Vec<IpAddr>,
        hold_limit_secs: u32,
    ) -> Result<Device, String> {
        let _ = self.calls.unbounded_send(Call::Apply {
            hold_limit_secs,
            carriers,
        });
        let (source, sink) = self.device.take().ok_or("one device")?;
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(()),
        })
    }
    fn stop(&mut self) -> Result<(), String> {
        let _ = self.calls.unbounded_send(Call::Stop);
        Ok(())
    }
}

/// This machine: whether the shell said its protection was lost, what a person was told, and how
/// far its clock went on.
#[derive(Clone, Default)]
pub(super) struct Here(
    pub(super) Protection,
    pub(super) Told,
    pub(super) Arc<AtomicU64>,
    pub(super) Arc<tokio::sync::Mutex<()>>,
);

pub(super) type Told = Arc<Mutex<Vec<VpnStopReason>>>;

impl Surroundings for Here {
    fn protection(&self) -> &Protection {
        &self.0
    }
    fn turn(&self) -> Arc<tokio::sync::Mutex<()>> {
        self.3.clone()
    }
    fn blocking_ended(&self, why: VpnStopReason) {
        self.1.lock().push(why);
    }
    fn local_networks(&self) -> Vec<IpNet> {
        vec![IpNet::new("192.168.1.0".parse().unwrap(), 24).unwrap()]
    }
    fn carriers(&self) -> Vec<IpAddr> {
        vec!["203.0.113.7".parse().unwrap()]
    }
    fn now_ms(&self) -> u64 {
        1_000 + self.2.load(Ordering::Relaxed)
    }
}

pub(super) fn grant() -> Grant {
    Grant {
        v4: Some((Ipv4Addr::from(ME), 16)),
        v6: None,
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        routes: vec![IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap()],
        mtu: 1280,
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
