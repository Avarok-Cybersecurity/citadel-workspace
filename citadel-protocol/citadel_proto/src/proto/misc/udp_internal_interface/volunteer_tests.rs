//! A volunteer route's datagrams over a real loopback QUIC connection standing for the inner one,
//! with the leg to the volunteer recorded: a VPN packet leaves only on the VPN channel, within the
//! route's MTU and the leg's room, and the receiver drops what came on the wrong carrier.

use std::sync::atomic::Ordering;
use std::time::Duration;

use citadel_io::tokio;
use citadel_io::Mutex;
use citadel_types::proto::volunteer::frame::{classify, Framed};
use futures::{SinkExt, StreamExt};

use super::sink::WAIT_MOST;
use super::*;
use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::misc::udp_internal_interface::quic::loopback;
use crate::proto::packet::packet_flags::cmd::aux::udp::{STREAM, VPN};
use crate::proto::packet::packet_flags::cmd::primary::UDP;
use citadel_io::ErrorCode;

const TID: u32 = 77;
const MTU: usize = 1200;
const BRIEF: Duration = Duration::from_millis(300);

/// The leg to the volunteer, recorded; its backlog is the test's to set. A recorder, not a mock:
/// the leg's own sending is proved in `hub_plane_tests`.
#[derive(Debug)]
struct Leg {
    sent: Mutex<Vec<Bytes>>,
    backlog: Mutex<Option<(usize, usize)>>,
}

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
fn packet(aux: u8, len: usize) -> Bytes {
    let mut p = vec![0u8; len.max(HDP_HEADER_BYTE_LEN)];
    (p[0], p[1]) = (UDP, aux);
    Bytes::from(p)
}

struct Rig {
    sink: VolunteerDatagramSink,
    stream: VolunteerDatagramStream,
    leg: Arc<Leg>,
    vpn_in: mpsc::Sender<Bytes>,
    drops: Arc<VpnCarrierDrops>,
    /// The inner connection's other end.
    peer: citadel_wire::exports::Connection,
    /// Keeps the loopback's endpoints open.
    _l: Box<dyn std::any::Any>,
}

async fn rig(channel: bool) -> Rig {
    let l = loopback().await;
    let quic = QuicUdpSocketConnector::new(l.client.clone(), LOCAL);
    let leg = Arc::new(Leg {
        sent: Mutex::new(vec![]),
        backlog: Mutex::new(Some((0, 1 << 20))),
    });
    let (vpn_in, inbound) = mpsc::channel(8);
    let end = VpnChannelEnd {
        tid: TID,
        outlet: leg.clone(),
        inbound,
        mtu: MTU,
    };
    let drops = Arc::new(VpnCarrierDrops::default());
    let socket = VolunteerDatagrams::new(quic, channel.then_some(end), drops.clone());
    let (sink, stream) = socket.into_split();
    Rig {
        sink,
        stream,
        leg,
        vpn_in,
        drops,
        peer: l.server.clone(),
        _l: Box::new(l),
    }
}

const LOCAL: SocketAddr = SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST), 0);

impl Rig {
    async fn inner_datagram(&self) -> Option<Bytes> {
        tokio::time::timeout(BRIEF, self.peer.read_datagram())
            .await
            .ok()?
            .ok()
    }
}

#[tokio::test]
async fn a_vpn_packet_leaves_on_the_vpn_channel_and_never_in_the_inner_connection() {
    let mut r = rig(true).await;
    let vpn = packet(VPN, 300);
    r.sink.send(vpn.clone()).await.unwrap();
    assert_eq!(r.inner_datagram().await, None, "VPN inside");
    let sent = r.leg.sent.lock().clone();
    match sent.as_slice() {
        [frame] => match classify(frame) {
            Framed::Tunnel {
                tid,
                payload,
                vpn: tagged,
            } => {
                assert!(
                    tagged,
                    "on the VPN channel, where the volunteer sees the tag"
                );
                assert_eq!((tid, payload), (TID, &vpn[..]), "on the route's tunnel id");
            }
            other => panic!("{other:?}"),
        },
        other => panic!("{other:?}"),
    }
    let chat = packet(STREAM, 300);
    r.sink.send(chat.clone()).await.unwrap();
    assert_eq!(r.inner_datagram().await, Some(chat), "the rest ride inside");
    assert_eq!(r.leg.sent.lock().len(), 1);
}

#[tokio::test]
async fn a_vpn_packet_of_the_routes_mtu_crosses_and_one_byte_more_is_refused() {
    let mut r = rig(true).await;
    r.sink.send(packet(VPN, MTU)).await.unwrap();
    let over = r.sink.send(packet(VPN, MTU + 1)).await.unwrap_err();
    assert_eq!(over.code(), ErrorCode::UdpDatagramTooLarge);
    assert_eq!(r.leg.sent.lock().len(), 1);
}

/// Control: shed at once in `poll_waiting` when the leg is full, and the packet is lost.
#[tokio::test]
async fn a_vpn_packet_waits_while_the_leg_is_past_half_full_then_crosses() {
    let mut r = rig(true).await;
    *r.leg.backlog.lock() = Some((600, 1000));
    let leg = r.leg.clone();
    let drain = async move {
        tokio::time::sleep(WAIT_MOST / 5).await;
        assert!(leg.sent.lock().is_empty(), "sent past half the leg");
        *leg.backlog.lock() = Some((0, 1000));
    };
    let (sent, ()) = tokio::join!(r.sink.send(packet(VPN, 300)), drain);
    sent.unwrap();
    assert_eq!(r.leg.sent.lock().len(), 1);
    assert_eq!(r.drops.shed.load(Ordering::Relaxed), 0);
}

/// A gone leg sheds at once, and one that stays full sheds after `WAIT_MOST`; chat still goes.
/// Control: drop the `since.elapsed()` bound and the second send never returns.
#[tokio::test]
async fn a_vpn_packet_is_shed_when_the_leg_is_gone_or_never_drains_and_chat_still_goes() {
    let mut r = rig(true).await;
    *r.leg.backlog.lock() = None;
    r.sink.send(packet(VPN, 300)).await.unwrap();
    *r.leg.backlog.lock() = Some((600, 1000));
    let stuck = r.sink.send(packet(VPN, 300));
    tokio::time::timeout(WAIT_MOST * 4, stuck)
        .await
        .expect("shed")
        .unwrap();
    assert!(r.leg.sent.lock().is_empty());
    assert_eq!(r.drops.shed.load(Ordering::Relaxed), 2);
    let chat = packet(STREAM, 300);
    r.sink.send(chat.clone()).await.unwrap();
    assert_eq!(r.inner_datagram().await, Some(chat));
}

/// A burst far larger than half the leg crosses whole and in order while the leg drains a few
/// frames at a time. Control: shed at once in `poll_waiting` when the leg is full, and frames are
/// lost.
#[tokio::test]
async fn a_burst_larger_than_half_the_leg_crosses_whole_and_in_order() {
    let mut r = rig(true).await;
    *r.leg.backlog.lock() = Some((0, 4096));
    let leg = r.leg.clone();
    let drainer = tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(5)).await;
            *leg.backlog.lock() = Some((0, 4096));
        }
    });
    for n in 0..40u8 {
        let mut p = BytesMut::from(&packet(VPN, 1000)[..]);
        p[HDP_HEADER_BYTE_LEN] = n;
        r.sink.send(p.freeze()).await.unwrap();
    }
    drainer.abort();
    let order: Vec<u8> = r
        .leg
        .sent
        .lock()
        .iter()
        .map(|frame| match classify(frame) {
            Framed::Tunnel { payload, .. } => payload[HDP_HEADER_BYTE_LEN],
            other => panic!("{other:?}"),
        })
        .collect();
    assert_eq!(order, (0..40).collect::<Vec<u8>>());
    assert_eq!(r.drops.shed.load(Ordering::Relaxed), 0);
}

#[tokio::test]
async fn with_no_vpn_channel_a_vpn_packet_is_dropped_and_counted_never_sent_inside() {
    let mut r = rig(false).await;
    r.sink.send(packet(VPN, 300)).await.unwrap();
    assert_eq!(r.inner_datagram().await, None);
    assert_eq!(r.drops.no_channel.load(Ordering::Relaxed), 1);
}

#[tokio::test]
async fn the_receiver_drops_and_counts_what_came_on_the_wrong_carrier() {
    let mut r = rig(true).await;
    r.peer.send_datagram(packet(VPN, 300)).unwrap();
    r.vpn_in.send(packet(STREAM, 300)).await.unwrap();
    let chat = packet(STREAM, 301);
    let vpn = packet(VPN, 302);
    r.peer.send_datagram(chat.clone()).unwrap();
    r.vpn_in.send(vpn.clone()).await.unwrap();
    let mut got = Vec::new();
    for _ in 0..2 {
        let next = tokio::time::timeout(Duration::from_secs(5), r.stream.next());
        got.push(next.await.unwrap().unwrap().unwrap().0.len());
    }
    got.sort();
    assert_eq!(
        got,
        [301, 302],
        "only chat inside and VPN on its channel are delivered"
    );
    assert_eq!(r.drops.inside_inner.load(Ordering::Relaxed), 1);
    assert_eq!(r.drops.not_vpn.load(Ordering::Relaxed), 1);
}
