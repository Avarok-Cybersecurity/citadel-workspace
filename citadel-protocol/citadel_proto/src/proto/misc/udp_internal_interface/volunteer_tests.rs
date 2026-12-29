//! A volunteer route's datagrams over a real loopback QUIC connection standing for the inner one,
//! in every build: with no VPN channel a VPN packet is dropped and counted, never sent inside, and
//! one arriving inside is dropped. The rig, with the leg to the volunteer recorded, serves the VPN
//! channel's own tests (`channel_tests`) in a build with `vpn`.

use std::sync::atomic::Ordering;
use std::time::Duration;

use citadel_io::tokio;
#[cfg(feature = "vpn")]
use citadel_io::Mutex;
use futures::{SinkExt, StreamExt};

use super::*;
use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::misc::udp_internal_interface::quic::loopback;
use crate::proto::packet::packet_flags::cmd::aux::udp::{STREAM, VPN};
use crate::proto::packet::packet_flags::cmd::primary::UDP;

#[cfg(feature = "vpn")]
pub(super) const TID: u32 = 77;
#[cfg(feature = "vpn")]
pub(super) const MTU: usize = 1200;
pub(super) const BRIEF: Duration = Duration::from_millis(300);

/// The leg to the volunteer, recorded; its backlog is the test's to set. A recorder, not a mock:
/// the leg's own sending is proved in `hub_plane_tests`.
#[cfg(feature = "vpn")]
#[derive(Debug)]
pub(super) struct Leg {
    pub(super) sent: Mutex<Vec<Bytes>>,
    pub(super) backlog: Mutex<Option<(usize, usize)>>,
}

#[cfg(feature = "vpn")]
impl VpnOutlet for Leg {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        if let Some((held, _)) = self.backlog.lock().as_mut() {
            *held += frame.len();
        }
        self.sent.lock().push(frame);
        Ok(())
    }
    fn backlog(&self) -> Option<(usize, usize)> {
        *self.backlog.lock()
    }
}

/// A sealed packet's shape: a header whose command is `aux` under UDP, then `len` bytes in all.
pub(super) fn packet(aux: u8, len: usize) -> Bytes {
    let mut p = vec![0u8; len.max(HDP_HEADER_BYTE_LEN)];
    (p[0], p[1]) = (UDP, aux);
    Bytes::from(p)
}

pub(super) struct Rig {
    pub(super) sink: VolunteerDatagramSink,
    pub(super) stream: VolunteerDatagramStream,
    #[cfg(feature = "vpn")]
    pub(super) leg: Arc<Leg>,
    #[cfg(feature = "vpn")]
    pub(super) vpn_in: mpsc::Sender<Bytes>,
    pub(super) drops: Arc<VpnCarrierDrops>,
    /// The inner connection's other end.
    pub(super) peer: citadel_wire::exports::Connection,
    /// Keeps the loopback's endpoints open.
    _l: Box<dyn std::any::Any>,
}

/// A route's datagrams with a VPN channel when `channel`, which only a build with `vpn` has.
pub(super) async fn rig(channel: bool) -> Rig {
    let l = loopback().await;
    let quic = QuicUdpSocketConnector::new(l.client.clone(), LOCAL);
    #[cfg(feature = "vpn")]
    let (leg, vpn_in, end) = {
        let leg = Arc::new(Leg {
            sent: Mutex::new(vec![]),
            backlog: Mutex::new(Some((0, 1 << 20))),
        });
        let (vpn_in, end) = VpnChannelEnd::open(TID, leg.clone(), MTU);
        (leg, vpn_in, channel.then_some(end))
    };
    #[cfg(not(feature = "vpn"))]
    let end: Option<VpnChannelEnd> = match channel {
        true => panic!("a build without vpn has no VPN channel"),
        false => None,
    };
    let drops = Arc::new(VpnCarrierDrops::default());
    let socket = VolunteerDatagrams::new(quic, end, drops.clone());
    let (sink, stream) = socket.into_split();
    Rig {
        sink,
        stream,
        #[cfg(feature = "vpn")]
        leg,
        #[cfg(feature = "vpn")]
        vpn_in,
        drops,
        peer: l.server.clone(),
        _l: Box::new(l),
    }
}

const LOCAL: SocketAddr = SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST), 0);

impl Rig {
    pub(super) async fn inner_datagram(&self) -> Option<Bytes> {
        tokio::time::timeout(BRIEF, self.peer.read_datagram())
            .await
            .ok()?
            .ok()
    }
}

#[tokio::test]
async fn with_no_vpn_channel_a_vpn_packet_is_dropped_and_counted_never_sent_inside() {
    let mut r = rig(false).await;
    r.sink.send(packet(VPN, 300)).await.unwrap();
    assert_eq!(r.inner_datagram().await, None);
    assert_eq!(r.drops.no_channel.load(Ordering::Relaxed), 1);
}

/// In every build a VPN packet that arrives inside the inner connection is dropped and counted:
/// it walked past the volunteer's gate. Control: deliver it in `poll_quic` and it arrives.
#[tokio::test]
async fn a_vpn_packet_inside_the_inner_connection_is_dropped_and_counted() {
    let mut r = rig(false).await;
    r.peer.send_datagram(packet(VPN, 300)).unwrap();
    r.peer.send_datagram(packet(STREAM, 301)).unwrap();
    let next = tokio::time::timeout(Duration::from_secs(5), r.stream.next());
    assert_eq!(next.await.unwrap().unwrap().unwrap().0.len(), 301);
    assert_eq!(r.drops.inside_inner.load(Ordering::Relaxed), 1);
}
