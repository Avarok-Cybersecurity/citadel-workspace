//! A tunnel through a volunteer presented to quinn as a UDP socket, so the pair's QUIC runs
//! unchanged over it, as it does over a TURN allocation (`turn_relay::TurnRelaySocket`).
//!
//! A tunnel has exactly one far end, so the socket answers to fixed documentation addresses
//! (RFC 5737) rather than real ones: the volunteer never learns either end's address from it,
//! and neither end learns the other's.

use std::fmt::{Debug, Formatter};
use std::io::{self, IoSliceMut};
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};

use bytes::Bytes;
use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
use citadel_types::proto::volunteer::frame::encode_tunnel;
use quinn::udp::{RecvMeta, Transmit};
use quinn::{AsyncUdpSocket, UdpPoller};

/// The address this end's tunnel socket reports as its own.
pub const PEER_RELAY_LOCAL_ADDR: SocketAddr = SocketAddr::new(
    std::net::IpAddr::V4(std::net::Ipv4Addr::new(192, 0, 2, 1)),
    1,
);
/// The address the tunnel's far end is known by.
pub const PEER_RELAY_REMOTE_ADDR: SocketAddr = SocketAddr::new(
    std::net::IpAddr::V4(std::net::Ipv4Addr::new(192, 0, 2, 2)),
    1,
);

/// Where a tunnel frame goes: the link to the volunteer. Sends never block; a full link sheds,
/// as a congested socket does, and the inner QUIC connection backs off.
pub trait TunnelOutlet: Send + Sync + Debug {
    fn send(&self, frame: Bytes) -> io::Result<()>;
}

pub struct PeerRelaySocket {
    tid: u32,
    outlet: Arc<dyn TunnelOutlet>,
    /// Payloads of this tunnel's frames, the header already removed by the link's demultiplexer.
    inbound: Mutex<UnboundedReceiver<Bytes>>,
}

impl PeerRelaySocket {
    pub fn new(tid: u32, outlet: Arc<dyn TunnelOutlet>, inbound: UnboundedReceiver<Bytes>) -> Self {
        Self {
            tid,
            outlet,
            inbound: Mutex::new(inbound),
        }
    }
}

impl Debug for PeerRelaySocket {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PeerRelaySocket")
            .field("tid", &self.tid)
            .finish()
    }
}

#[derive(Debug)]
struct AlwaysWritable;

impl UdpPoller for AlwaysWritable {
    fn poll_writable(self: Pin<&mut Self>, _cx: &mut Context) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }
}

impl AsyncUdpSocket for PeerRelaySocket {
    fn create_io_poller(self: Arc<Self>) -> Pin<Box<dyn UdpPoller>> {
        Box::pin(AlwaysWritable)
    }

    fn try_send(&self, transmit: &Transmit) -> io::Result<()> {
        // max_transmit_segments() is 1, so quinn never hands over a GSO batch.
        let mut frame = Vec::new();
        encode_tunnel(self.tid, transmit.contents, &mut frame);
        self.outlet.send(Bytes::from(frame))
    }

    fn poll_recv(
        &self,
        cx: &mut Context,
        bufs: &mut [IoSliceMut<'_>],
        meta: &mut [RecvMeta],
    ) -> Poll<io::Result<usize>> {
        let mut inbound = self
            .inbound
            .lock()
            .expect("never poisoned: no panic while held");
        let mut filled = 0;
        while filled < bufs.len().min(meta.len()) {
            let next = match filled {
                0 => match inbound.poll_recv(cx) {
                    Poll::Ready(Some(d)) => d,
                    Poll::Ready(None) => {
                        return Poll::Ready(Err(io::Error::new(
                            io::ErrorKind::BrokenPipe,
                            "the tunnel closed",
                        )))
                    }
                    Poll::Pending => return Poll::Pending,
                },
                _ => match inbound.try_recv() {
                    Ok(d) => d,
                    Err(_) => break,
                },
            };
            let len = next.len().min(bufs[filled].len());
            bufs[filled][..len].copy_from_slice(&next[..len]);
            meta[filled] = RecvMeta {
                addr: PEER_RELAY_REMOTE_ADDR,
                len,
                stride: len,
                ecn: None,
                dst_ip: None,
            };
            filled += 1;
        }
        Poll::Ready(Ok(filled))
    }

    fn local_addr(&self) -> io::Result<SocketAddr> {
        Ok(PEER_RELAY_LOCAL_ADDR)
    }

    /// The MTU is fixed from the volunteer's links at setup; probing through it measures nothing.
    fn may_fragment(&self) -> bool {
        true
    }
}
