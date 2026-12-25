//! VPN over a volunteer's route, end to end through three real sessions' hubs: A's and C's ends
//! of the tunnel B forwards, the route's inner QUIC connection over it, and each end's datagram
//! socket as a PeerRelay route makes it. What B sends each end is watched on its legs.

use std::sync::atomic::Ordering;

use citadel_io::Mutex;
use citadel_types::proto::volunteer::frame::{classify, Framed};
use citadel_types::proto::vpn::{VpnPathRefusal, UDP_CMD_AUX_VPN};
use citadel_types::proto::{PathKind, RelayClass};
use futures::{SinkExt, StreamExt};

use super::*;
use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::link::p2p::volunteer_vpn::has_vpn_channel;
use crate::proto::misc::udp_internal_interface::{
    DatagramCitadelSocket, QuicUdpSocketConnector, VolunteerDatagrams, VpnCarrierDrops,
};
#[cfg(feature = "vpn")]
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::vpn_route_fixtures::{gates, on_turn};

const BRIEF: Duration = Duration::from_millis(400);
const STREAM: u8 = 0;

/// A leg of B's that keeps a copy of every frame it carries.
#[derive(Debug)]
struct Watched(Arc<Wire>, Arc<Mutex<Vec<Bytes>>>);

impl Leg for Watched {
    fn backlog(&self) -> (usize, usize) {
        Leg::backlog(&*self.0)
    }
    fn send(&self, frame: Bytes) -> bool {
        self.1.lock().push(frame.clone());
        Leg::send(&*self.0, frame)
    }
}

impl TunnelOutlet for Watched {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        self.1.lock().push(frame.clone());
        TunnelOutlet::send(&*self.0, frame)
    }
}

/// The payloads of the VPN-channel frames B sent towards C.
fn tagged(seen: &Mutex<Vec<Bytes>>) -> Vec<Bytes> {
    let frames = seen.lock();
    let payload = |f: &Bytes| match classify(f) {
        Framed::Tunnel { vpn: true, .. } => Some(f.slice(5..)),
        _ => None,
    };
    frames.iter().filter_map(payload).collect()
}

fn packet(aux: u8, len: usize) -> Bytes {
    let mut p = vec![0u8; len.max(HDP_HEADER_BYTE_LEN)];
    (p[0], p[1]) = (crate::proto::packet::packet_flags::cmd::primary::UDP, aux);
    Bytes::from(p)
}

type Socket = (
    <VolunteerDatagrams as DatagramCitadelSocket>::Sender,
    <VolunteerDatagrams as DatagramCitadelSocket>::Receiver,
);

struct Route {
    a: Socket,
    c: Socket,
    a_drops: Arc<VpnCarrierDrops>,
    to_c: Arc<Mutex<Vec<Bytes>>>,
    _streams: (GenericNetworkStream, GenericNetworkStream),
}

fn conn_of(stream: &GenericNetworkStream) -> citadel_wire::exports::Connection {
    match stream {
        GenericNetworkStream::P2P(_, _, _, Some(conn), _) => conn.clone(),
        _ => panic!("a route over a tunnel runs QUIC"),
    }
}

/// A's and C's datagram sockets on the route through B, with a VPN channel when `channel`.
async fn route(w: &World, channel: bool) -> Route {
    let (a, b, c) = (hub(&w.a, A), hub(&w.b, B), hub(&w.c, C));
    let to_c = Arc::new(Mutex::new(vec![]));
    a.set_leg(B, Some(Wire::to(b.clone(), A)));
    b.set_leg(A, Some(Wire::to(a.clone(), B)));
    c.set_leg(B, Some(Wire::to(b.clone(), C)));
    b.set_leg(
        C,
        Some(Arc::new(Watched(Wire::to(c.clone(), B), to_c.clone()))),
    );
    let mtu = inner_mtu(1252, 1252).unwrap();
    let vpn = channel.then_some(usize::from(mtu));
    let at_a = a.open_endpoint(B, w.ready.tid, vpn).unwrap();
    let at_c = c.open_endpoint(B, w.accepted.tid, vpn).unwrap();
    let id = QuicIdentity::generate().unwrap();
    let listener = p2p_listener_over_tunnel(at_a.socket, &id, mtu).unwrap();
    let accepted = tokio::task::spawn_local(accept_one(listener));
    let id = QuicIdentity::generate().unwrap();
    let dialled = p2p_connect_over_tunnel(at_c.socket, &id, mtu, BOUND)
        .await
        .unwrap();
    let Ok(accepted) = accepted.await.unwrap() else {
        panic!("A accepted no route")
    };
    let local = PEER_RELAY_REMOTE_ADDR;
    let socket = |stream, vpn, drops| {
        let quic = QuicUdpSocketConnector::new(conn_of(stream), local);
        VolunteerDatagrams::new(quic, vpn, drops).into_split()
    };
    let a_drops = at_a.drops.clone();
    Route {
        a: socket(&accepted, at_a.vpn, at_a.drops),
        c: socket(&dialled, at_c.vpn, at_c.drops),
        a_drops,
        to_c,
        _streams: (accepted, dialled),
    }
}

/// The lengths of what C's socket delivers within a brief wait.
async fn delivered(r: &mut Route) -> Vec<usize> {
    let mut got = vec![];
    while let Ok(Some(Ok((p, _)))) = tokio::time::timeout(BRIEF, r.c.1.next()).await {
        got.push(p.len());
    }
    got.sort();
    got
}

async fn send_both(r: &mut Route) {
    r.a.0.send(packet(UDP_CMD_AUX_VPN, 302)).await.unwrap();
    r.a.0.send(packet(STREAM, 301)).await.unwrap();
}

#[cfg(feature = "vpn")]
#[tokio::test]
async fn a_volunteer_with_vpn_relay_off_drops_and_counts_vpn_frames_and_chat_crosses() {
    local(async {
        let w = tunnel_up_at(Settings::First, vpn_tag(), false).await;
        let mut r = route(&w, true).await;
        send_both(&mut r).await;
        assert_eq!(delivered(&mut r).await, [301], "chat crosses, VPN does not");
        let b = hub(&w.b, B);
        let drops = b.plane.node.lock().plane_mut().vpn_drops();
        assert_eq!(
            drops.relay_off, 1,
            "dropped at the volunteer, by its tag, and counted"
        );
        assert!(tagged(&r.to_c).is_empty());
    })
    .await
}

#[cfg(feature = "vpn")]
#[tokio::test]
async fn with_vpn_relay_on_vpn_frames_cross_tagged_on_the_routes_own_tunnel() {
    local(async {
        let w = tunnel_up_at(Settings::First, vpn_tag(), true).await;
        let mut r = route(&w, true).await;
        send_both(&mut r).await;
        assert_eq!(delivered(&mut r).await, [301, 302]);
        let vpn = packet(UDP_CMD_AUX_VPN, 302);
        assert_eq!(
            tagged(&r.to_c),
            [vpn],
            "every VPN packet crossed tagged, none inside"
        );
    })
    .await
}

#[tokio::test]
async fn an_older_volunteer_means_no_vpn_and_nothing_tagged_is_sent() {
    local(async {
        let w = tunnel_up_at(Settings::First, gate(), true).await;
        let a = hub(&w.a, A);
        assert!(
            !has_vpn_channel(vpn_tag(), &a, B),
            "B is older than the VPN tag"
        );
        let mut r = route(&w, false).await;
        send_both(&mut r).await;
        assert_eq!(delivered(&mut r).await, [301]);
        assert_eq!(r.a_drops.no_channel.load(Ordering::Relaxed), 1);
        assert!(tagged(&r.to_c).is_empty());
        let cell = on_turn(Some(RelayClass::Ours), gates(true));
        cell.set_attached(P2pRoute::PeerRelay, Default::default());
        drop(tokio::task::spawn_local(
            cell.clone().follow_volunteer(a, B, false),
        ));
        tokio::task::yield_now().await;
        let declines = VpnPathRefusal::VolunteerNotRelaying {
            path: PathKind::PeerRelay,
        };
        assert_eq!(cell.vpn_refusal(), Some(declines), "refused at the sender");
    })
    .await
}

/// A build without VPN asks for a VPN channel and gets none, reads no word though B says it
/// relays, and sends nothing tagged: every VPN packet is dropped at the sender and counted.
/// Control: drop `cfg!(feature = "vpn")` from `has_vpn_channel`, or answer `true` from the
/// off branch of `relays_vpn`, and it fails.
#[cfg(not(feature = "vpn"))]
#[tokio::test]
async fn a_build_without_vpn_opens_no_channel_reads_no_word_and_sends_nothing_tagged() {
    local(async {
        let w = tunnel_up_at(Settings::First, vpn_tag(), true).await;
        let a = hub(&w.a, A);
        assert!(!has_vpn_channel(vpn_tag(), &a, B), "a channel without vpn");
        let mut r = route(&w, true).await;
        send_both(&mut r).await;
        assert_eq!(delivered(&mut r).await, [301], "chat crosses, VPN does not");
        assert_eq!(r.a_drops.no_channel.load(Ordering::Relaxed), 1);
        assert!(tagged(&r.to_c).is_empty());
        assert!(!a.relays_vpn(B), "a word read without vpn");
    })
    .await
}

#[cfg(feature = "vpn")]
#[path = "hub_vpn_word_tests.rs"]
mod word;
