//! A hub's data plane over three real sessions' hubs: the requester and the target each hold an
//! end of the tunnel the volunteer opened, and a QUIC connection of their own runs through it.
//! The legs are in-process links between the hubs; the framing over a real QUIC leg is proved
//! in `quic_framed_tests`.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use citadel_types::proto::volunteer::frame::inner_mtu;
use citadel_types::proto::volunteer::{Leg, TunnelEnd};
use citadel_wire::quic::{peer_certificate_digest, QuicClient, QuicIdentity, QuicPath, QuicServer};
use citadel_wire::udp_traversal::peer_relay::{TunnelOutlet, PEER_RELAY_REMOTE_ADDR};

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
        let at_a = a.open_endpoint(B, w.ready.tid).expect("A's end is free");
        let at_c = c.open_endpoint(B, w.accepted.tid).expect("C's end is free");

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
        assert!(b.open_endpoint(a_end.peer, a_end.tid).is_none());
        assert!(b.open_endpoint(c_end.peer, c_end.tid).is_none());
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
        let socket = a.open_endpoint(B, end.tid).expect("free");
        assert!(a.open_endpoint(B, end.tid).is_none(), "held once");
        drop(socket);
        a.close_endpoint(B, end.tid);
        assert!(!a.plane.node.lock().plane_mut().table().is_reserved(end));
        assert!(a.open_endpoint(B, end.tid).is_some());
    })
    .await
}
