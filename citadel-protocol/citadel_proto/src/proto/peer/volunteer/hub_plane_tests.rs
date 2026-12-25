//! A hub's data plane over three real sessions' hubs: the requester and the target each hold an
//! end of the tunnel the volunteer opened, and a QUIC connection of their own runs through it.
//! The legs are in-process links between the hubs; the framing over a real QUIC leg is proved
//! in `quic_framed_tests`.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use citadel_link::StageFailure;
use citadel_types::proto::volunteer::frame::{encode_tunnel, inner_mtu};
use citadel_types::proto::volunteer::{Leg, TunnelEnd};
use citadel_wire::quic::{peer_certificate_digest, QuicClient, QuicIdentity, QuicPath, QuicServer};
use citadel_wire::udp_traversal::peer_relay::{TunnelOutlet, PEER_RELAY_REMOTE_ADDR};

use crate::proto::link::p2p::direct::accept_one;
use crate::proto::link::p2p::volunteer_route::agree_route;
use crate::proto::link::p2p::volunteer_route_take::confirm_taken;
use crate::proto::misc::native_connect::{p2p_connect_over_tunnel, p2p_listener_over_tunnel};
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::peer::volunteer::hubs::VolunteerHub;
use crate::proto::peer::volunteer::pair_fixtures::*;

/// A link from `from` to the hub on its other end: what is sent arrives there as from `from`.
#[derive(Debug)]
struct Wire(UnboundedSender<Bytes>);

impl Wire {
    fn to(hub: Arc<VolunteerHub>, from: u64) -> Arc<Self> {
        let (tx, mut rx) = unbounded_channel::<Bytes>();
        drop(tokio::task::spawn_local(async move {
            while let Some(frame) = rx.recv().await {
                hub.on_frame(from, frame);
            }
        }));
        Arc::new(Self(tx))
    }
}

impl Leg for Wire {
    fn backlog(&self) -> (usize, usize) {
        (0, 1 << 20)
    }
    fn send(&self, frame: Bytes) -> bool {
        self.0.send(frame).is_ok()
    }
}

impl TunnelOutlet for Wire {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        self.0.send(frame).map_err(std::io::Error::other)
    }
}

fn hub(s: &Session, cid: u64) -> Arc<VolunteerHub> {
    s.hubs.subscribe(cid).borrow().clone().unwrap()
}

/// Joins `x` and `y` by a leg each way.
fn link(x: (u64, &Arc<VolunteerHub>), y: (u64, &Arc<VolunteerHub>)) {
    x.1.set_leg(y.0, Some(Wire::to(y.1.clone(), x.0)));
    y.1.set_leg(x.0, Some(Wire::to(x.1.clone(), y.0)));
}

#[tokio::test]
async fn a_pair_s_own_quic_runs_through_the_volunteer_s_hub() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let (a, b, c) = (hub(&w.a, A), hub(&w.b, B), hub(&w.c, C));
        link((A, &a), (B, &b));
        link((B, &b), (C, &c));
        let at_a = a
            .open_endpoint(B, w.ready.tid, None)
            .expect("A's end is free")
            .socket;
        let at_c = c
            .open_endpoint(B, w.accepted.tid, None)
            .expect("C's end is free")
            .socket;

        let mtu = inner_mtu(1252, 1252).unwrap();
        let (id_a, id_c) = (
            QuicIdentity::generate().unwrap(),
            QuicIdentity::generate().unwrap(),
        );
        let path = QuicPath::PeerRelayed { mtu };
        let server = QuicServer::new_self_signed_over(Arc::new(at_c), &id_c, path).unwrap();
        let client = QuicClient::new_peer_relayed_over(Arc::new(at_a), &id_a, mtu).unwrap();
        let listener = tokio::task::spawn_local(async move {
            let conn = server.endpoint.accept().await.unwrap().await.unwrap();
            let (mut send, mut recv) = conn.accept_bi().await.unwrap();
            let got = recv.read_to_end(1 << 16).await.unwrap();
            send.write_all(&got).await.unwrap();
            send.finish().unwrap();
            let _ = send.stopped().await;
            conn
        });
        let conn = tokio::time::timeout(Duration::from_secs(10), async {
            let connecting = client.endpoint.connect(PEER_RELAY_REMOTE_ADDR, "localhost");
            connecting.unwrap().await.unwrap()
        })
        .await
        .expect("the handshake crossed B's hub");
        assert_eq!(peer_certificate_digest(&conn), Some(id_c.digest()));
        let (mut send, mut recv) = conn.open_bi().await.unwrap();
        send.write_all(b"through the volunteer").await.unwrap();
        send.finish().unwrap();
        let echoed = tokio::time::timeout(Duration::from_secs(10), recv.read_to_end(1 << 16))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(echoed, b"through the volunteer");
        let _c_conn = listener.await.unwrap();
        let forwarded = |s: &Session| s.hubs.traffic().snapshot().volunteer_forwarded;
        let at_b = forwarded(&w.b);
        assert!(
            at_b.tx > 0 && at_b.rx >= at_b.tx,
            "B counts what it forwards: {at_b:?}"
        );
        assert_eq!(
            (forwarded(&w.a), forwarded(&w.c)),
            Default::default(),
            "an end forwards nothing"
        );
    })
    .await
}

#[tokio::test]
async fn an_end_the_volunteer_forwards_on_is_never_taken_as_an_endpoint() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let b = hub(&w.b, B);
        let ends = b.plane.node.lock().plane_mut().table().ends();
        let (_, a_end, c_end) = ends[0];
        assert!(b.open_endpoint(a_end.peer, a_end.tid, None).is_none());
        assert!(b.open_endpoint(c_end.peer, c_end.tid, None).is_none());
    })
    .await
}

#[tokio::test]
async fn a_closed_endpoint_frees_its_end() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let a = hub(&w.a, A);
        let end = TunnelEnd {
            peer: B,
            tid: w.ready.tid,
        };
        let socket = a.open_endpoint(B, end.tid, None).expect("free").socket;
        assert!(a.open_endpoint(B, end.tid, None).is_none(), "held once");
        drop(socket);
        a.close_endpoint(B, end.tid);
        assert!(!a.plane.node.lock().plane_mut().table().is_reserved(end));
        assert!(a.open_endpoint(B, end.tid, None).is_some());
    })
    .await
}

#[tokio::test]
async fn both_ends_learn_their_end_of_the_tunnel_and_agree_one_route() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let at_a = hub(&w.a, A)
            .tunnels
            .subscribe(C)
            .borrow()
            .expect("A learnt its end");
        let at_c = hub(&w.c, C)
            .tunnels
            .subscribe(A)
            .borrow()
            .expect("C learnt its end");
        assert_eq!((at_a.tid, at_c.tid), (w.ready.tid, w.accepted.tid));
        let agreed = agree_route(&at_a.into(), &at_c.into()).expect("a requester and a target");
        assert_eq!((agreed.forwarder, agreed.classes), (B, w.accepted.classes));
    })
    .await
}

/// The two ends' routes through B's hub, as the pair's own helpers open them.
async fn routes(w: &World) -> (GenericNetworkStream, GenericNetworkStream) {
    let (a, b, c) = (hub(&w.a, A), hub(&w.b, B), hub(&w.c, C));
    link((A, &a), (B, &b));
    link((B, &b), (C, &c));
    let mtu = inner_mtu(1252, 1252).unwrap();
    let at_a = a.open_endpoint(B, w.ready.tid, None).unwrap().socket;
    let at_c = c.open_endpoint(B, w.accepted.tid, None).unwrap().socket;
    let id = QuicIdentity::generate().unwrap();
    let listener = p2p_listener_over_tunnel(at_a, &id, mtu).unwrap();
    let accepted = tokio::task::spawn_local(accept_one(listener));
    let id = QuicIdentity::generate().unwrap();
    let dialled = p2p_connect_over_tunnel(at_c, &id, mtu, BOUND)
        .await
        .unwrap();
    let accepted = accepted.await.unwrap();
    match accepted {
        Ok(accepted) => (accepted, dialled),
        Err(_) => panic!("A accepted no route"),
    }
}

#[tokio::test]
async fn both_ends_taking_the_route_both_attach_it() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let (mut at_a, mut at_c) = routes(&w).await;
        let (a, c) = tokio::join!(
            confirm_taken(&mut at_a, BOUND),
            confirm_taken(&mut at_c, BOUND)
        );
        assert!(a.is_ok() && c.is_ok(), "{a:?} {c:?}");
    })
    .await
}

#[tokio::test]
async fn an_end_that_takes_the_route_alone_leaves_the_other_nothing_to_take() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let (mut at_a, mut at_c) = routes(&w).await;
        let alone = confirm_taken(&mut at_a, Duration::from_millis(500)).await;
        assert_eq!(alone, Err(StageFailure::Timeout), "nobody answered");
        tokio::time::sleep(Duration::from_millis(200)).await;
        let late = confirm_taken(&mut at_c, BOUND).await;
        assert!(
            late.is_err(),
            "the route ended before the other end took it"
        );
    })
    .await
}

#[tokio::test]
async fn an_end_whose_route_is_gone_is_free_again_at_the_next_frame() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let a = hub(&w.a, A);
        let socket = a.open_endpoint(B, w.ready.tid, None).unwrap().socket;
        assert!(a.open_endpoint(B, w.ready.tid, None).is_none(), "held");
        drop(socket);
        let mut frame = Vec::new();
        encode_tunnel(w.ready.tid, b"late", &mut frame);
        a.on_frame(B, Bytes::from(frame));
        assert!(a.open_endpoint(B, w.ready.tid, None).is_some(), "freed");
    })
    .await
}

#[path = "hub_stop_tests.rs"]
mod stop;

#[path = "hub_vpn_tests.rs"]
mod vpn;
