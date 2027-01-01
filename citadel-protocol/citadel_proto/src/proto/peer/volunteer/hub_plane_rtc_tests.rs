//! The volunteer's data plane over WebRTC legs: every leg is a framed WebRTC channel, as a native
//! node's route to a browser is, and a pair's own QUIC connection runs through the volunteer. The
//! channels are in-process, each holding as few messages as a real unordered channel does, so a
//! leg that fills sheds as the real one would.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc;
use citadel_types::proto::volunteer::frame::inner_mtu;
use citadel_wire::quic::{peer_certificate_digest, QuicClient, QuicIdentity, QuicPath, QuicServer};
use citadel_wire::udp_traversal::peer_relay::PEER_RELAY_REMOTE_ADDR;
use citadel_wire::udp_traversal::webrtc::RtcChannel;

use crate::proto::misc::udp_internal_interface::RtcDatagrams;
use crate::proto::peer::volunteer::hubs::VolunteerHub;
use crate::proto::peer::volunteer::link::{RtcLeg, RTC_LEG_DATAGRAM};
use crate::proto::peer::volunteer::pair_fixtures::*;

/// Messages a WebRTC unordered channel holds for its driver (`webrtc::channel`).
const CHANNEL_HOLDS: usize = 2;

fn hub(s: &Session, cid: u64) -> Arc<VolunteerHub> {
    s.hubs.subscribe(cid).borrow().clone().unwrap()
}

/// `hub`'s framed end of a channel to `peer`: tunnel frames it receives go to the hub as from
/// `peer`, and the leg it sends on is set. Returns the socket, which must stay alive.
fn rtc_end(hub: &Arc<VolunteerHub>, peer: u64, channel: RtcChannel) -> RtcDatagrams {
    let (tunnels, mut frames) = mpsc::channel::<Bytes>(1024);
    let (socket, sender) = RtcDatagrams::new(channel).framed(tunnels);
    let to = hub.clone();
    drop(tokio::task::spawn_local(async move {
        while let Some(frame) = frames.recv().await {
            to.on_frame(peer, frame);
        }
    }));
    hub.set_leg(peer, Some(Arc::new(RtcLeg::spawn(sender))));
    socket
}

/// Joins `x` and `y` by a WebRTC channel, each end framed.
fn link(x: (u64, &Arc<VolunteerHub>), y: (u64, &Arc<VolunteerHub>)) -> [RtcDatagrams; 2] {
    let (x_tx, y_rx) = mpsc::channel(CHANNEL_HOLDS);
    let (y_tx, x_rx) = mpsc::channel(CHANNEL_HOLDS);
    let at_x = RtcChannel {
        paced: x_tx.clone(),
        sender: x_tx,
        messages: x_rx,
    };
    let at_y = RtcChannel {
        paced: y_tx.clone(),
        sender: y_tx,
        messages: y_rx,
    };
    [rtc_end(x.1, y.0, at_x), rtc_end(y.1, x.0, at_y)]
}

#[tokio::test]
async fn a_pair_s_own_quic_runs_through_a_volunteer_over_webrtc_legs() {
    local(async {
        let w = tunnel_up(Settings::First).await;
        let (a, b, c) = (hub(&w.a, A), hub(&w.b, B), hub(&w.c, C));
        let _ab = link((A, &a), (B, &b));
        let _bc = link((B, &b), (C, &c));
        let at_a = a
            .open_endpoint(B, w.ready.tid, None)
            .expect("A's end is free")
            .socket;
        let at_c = c
            .open_endpoint(B, w.accepted.tid, None)
            .expect("C's end is free")
            .socket;

        let mtu = inner_mtu(RTC_LEG_DATAGRAM, RTC_LEG_DATAGRAM).unwrap();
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
        let conn = tokio::time::timeout(Duration::from_secs(20), async {
            let connecting = client.endpoint.connect(PEER_RELAY_REMOTE_ADDR, "localhost");
            connecting.unwrap().await.unwrap()
        })
        .await
        .expect("the handshake crossed B over WebRTC legs");
        assert_eq!(peer_certificate_digest(&conn), Some(id_c.digest()));
        let (mut send, mut recv) = conn.open_bi().await.unwrap();
        let sent = vec![7u8; 8 * 1024];
        send.write_all(&sent).await.unwrap();
        send.finish().unwrap();
        let echoed = tokio::time::timeout(Duration::from_secs(20), recv.read_to_end(1 << 16))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            echoed, sent,
            "several datagrams each way, through B's two WebRTC legs"
        );
        let _c_conn = listener.await.unwrap();
    })
    .await
}
