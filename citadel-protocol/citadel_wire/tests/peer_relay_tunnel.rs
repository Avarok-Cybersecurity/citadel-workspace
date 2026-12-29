//! Two endpoints run their own QUIC connection through a volunteer's forwarding plane, in
//! memory: the plane sees tunnel ids and lengths, rewrites the id, and forwards (VR2). The pair's
//! connection is the ordinary one, so its certificates bind it as they do a direct path (S3).
#![cfg(not(target_family = "wasm"))]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::{Bytes, BytesMut};
use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use citadel_types::proto::volunteer::frame::{classify, inner_mtu, Framed, TUNNEL_HEADER_LEN};
use citadel_types::proto::volunteer::{
    ForwardingPlane, Leg, PlaneOutcome, TunnelTable, VolunteerRelayConfig,
};
use citadel_types::proto::{PathClass, PathClasses};
use citadel_wire::quic::{peer_certificate_digest, QuicIdentity, QuicPath};
use citadel_wire::quic::{QuicClient, QuicServer};
use citadel_wire::udp_traversal::peer_relay::{
    PeerRelaySocket, TunnelOutlet, PEER_RELAY_REMOTE_ADDR,
};

const A: u64 = 1;
const C: u64 = 3;
/// What each of the volunteer's links carries in one datagram; larger ones are lost.
const LEG_DATAGRAM: usize = 1252;

/// What the volunteer does to frames it forwards from A.
#[derive(Copy, Clone, PartialEq)]
enum Volunteer {
    Honest,
    FlipsABit,
}

/// The volunteer's link to one endpoint: frames go to that endpoint's demultiplexer.
struct ToEndpoint {
    demux: UnboundedSender<Bytes>,
    behaviour: Volunteer,
}

impl Leg for ToEndpoint {
    fn backlog(&self) -> (usize, usize) {
        (0, 4096)
    }
    fn send(&self, frame: Bytes) -> bool {
        if frame.len() > LEG_DATAGRAM {
            return true; // lost on the link, as an oversized datagram is
        }
        let frame = match self.behaviour {
            Volunteer::Honest => frame,
            Volunteer::FlipsABit => {
                let mut f = BytesMut::from(&frame[..]);
                if f.len() > TUNNEL_HEADER_LEN + 20 {
                    f[TUNNEL_HEADER_LEN + 20] ^= 0x01;
                }
                f.freeze()
            }
        };
        self.demux.send(frame).is_ok()
    }
}

/// An endpoint's link to the volunteer: frames are handed to the plane as coming from `peer`.
#[derive(Debug)]
struct ToVolunteer {
    peer: u64,
    plane: UnboundedSender<(u64, BytesMut)>,
}

impl TunnelOutlet for ToVolunteer {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        if frame.len() > LEG_DATAGRAM {
            return Ok(()); // lost on the link, as an oversized datagram is
        }
        let _ = self.plane.send((self.peer, BytesMut::from(&frame[..])));
        Ok(())
    }
}

struct Rig {
    a: PeerRelaySocket,
    c: PeerRelaySocket,
    outcomes: Arc<Mutex<Vec<PlaneOutcome>>>,
    mtu: u16,
}

/// Opens one tunnel A–C at a volunteer and wires both ends to it. Frames into C's demultiplexer
/// are flipped when `to_c` says so.
fn rig(to_c: Volunteer) -> Rig {
    let mtu = inner_mtu(LEG_DATAGRAM, LEG_DATAGRAM).expect("legs carry a QUIC datagram");
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg, PathClass::File]);
    let mut table = TunnelTable::new(&VolunteerRelayConfig::CONSERVATIVE, Duration::ZERO);
    let (_, a_end, c_end) = table.open(A, C, classes, Duration::ZERO).unwrap();
    let mut plane = ForwardingPlane::new(table);

    let demux = |tid: u32| {
        let (frames_tx, mut frames_rx) = unbounded_channel::<Bytes>();
        let (payload_tx, payload_rx) = unbounded_channel::<Bytes>();
        tokio::spawn(async move {
            while let Some(frame) = frames_rx.recv().await {
                if let Framed::Tunnel {
                    tid: got, payload, ..
                } = classify(&frame)
                {
                    if got == tid {
                        let _ = payload_tx.send(Bytes::copy_from_slice(payload));
                    }
                }
            }
        });
        (frames_tx, payload_rx)
    };
    let (a_frames, a_inbound) = demux(a_end.tid);
    let (c_frames, c_inbound) = demux(c_end.tid);
    plane.add_leg(
        A,
        ToEndpoint {
            demux: a_frames,
            behaviour: Volunteer::Honest,
        },
    );
    plane.add_leg(
        C,
        ToEndpoint {
            demux: c_frames,
            behaviour: to_c,
        },
    );

    let (plane_tx, mut plane_rx) = unbounded_channel::<(u64, BytesMut)>();
    let outcomes = Arc::new(Mutex::new(Vec::new()));
    let seen = outcomes.clone();
    tokio::spawn(async move {
        let start = tokio::time::Instant::now();
        while let Some((from, frame)) = plane_rx.recv().await {
            let out = plane.on_frame(from, frame, start.elapsed());
            seen.lock().unwrap().push(out);
        }
    });
    let outlet = |peer| {
        Arc::new(ToVolunteer {
            peer,
            plane: plane_tx.clone(),
        })
    };
    Rig {
        a: PeerRelaySocket::new(a_end.tid, outlet(A), a_inbound),
        c: PeerRelaySocket::new(c_end.tid, outlet(C), c_inbound),
        outcomes,
        mtu,
    }
}

#[tokio::test]
async fn a_pair_runs_its_own_quic_through_the_volunteer_both_ways() {
    let r = rig(Volunteer::Honest);
    let (id_a, id_c) = (
        QuicIdentity::generate().unwrap(),
        QuicIdentity::generate().unwrap(),
    );
    let path = QuicPath::PeerRelayed { mtu: r.mtu };
    let c = QuicServer::new_self_signed_over(Arc::new(r.c), &id_c, path).unwrap();
    let a = QuicClient::new_peer_relayed_over(Arc::new(r.a), &id_a, r.mtu).unwrap();

    let listener = tokio::spawn(async move {
        let conn = c.endpoint.accept().await.unwrap().await.unwrap();
        let (mut send, mut recv) = conn.accept_bi().await.unwrap();
        let got = recv.read_to_end(1 << 20).await.unwrap();
        send.write_all(&got).await.unwrap();
        send.finish().unwrap();
        let _ = send.stopped().await;
        (conn, got.len())
    });
    let conn = tokio::time::timeout(Duration::from_secs(10), async {
        a.endpoint
            .connect(PEER_RELAY_REMOTE_ADDR, "localhost")
            .unwrap()
            .await
            .unwrap()
    })
    .await
    .expect("the handshake crossed the volunteer");
    assert_eq!(
        peer_certificate_digest(&conn),
        Some(id_c.digest()),
        "A sees C's own certificate: the sealed probe can bind the route to it (S3)"
    );
    assert!(conn.max_datagram_size().unwrap() <= r.mtu as usize);

    let message: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
    let (mut send, mut recv) = conn.open_bi().await.unwrap();
    send.write_all(&message).await.unwrap();
    send.finish().unwrap();
    let echoed = tokio::time::timeout(Duration::from_secs(20), recv.read_to_end(1 << 20))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(echoed, message, "every byte, once, in order, both ways");
    let (c_conn, received) = listener.await.unwrap();
    assert_eq!(received, message.len());
    assert_eq!(peer_certificate_digest(&c_conn), Some(id_a.digest()));
    let outcomes = r.outcomes.lock().unwrap();
    assert!(outcomes.len() > 100, "the traffic crossed the plane");
    assert!(
        outcomes
            .iter()
            .all(|o| matches!(o, PlaneOutcome::Forwarded | PlaneOutcome::OverCap)),
        "nothing but forwarding and the cap's drops"
    );
    // 200 kB in a burst exceeds the 2 Mbit/s tunnel cap: the plane drops the excess rather than
    // queueing it, and the pair's QUIC recovers it, so every byte still arrives once, in order.
    assert!(
        outcomes.contains(&PlaneOutcome::OverCap),
        "the cap was reached and held"
    );
}

#[tokio::test]
async fn a_volunteer_that_alters_datagrams_delivers_nothing() {
    let r = rig(Volunteer::FlipsABit);
    let (id_a, id_c) = (
        QuicIdentity::generate().unwrap(),
        QuicIdentity::generate().unwrap(),
    );
    let path = QuicPath::PeerRelayed { mtu: r.mtu };
    let c = QuicServer::new_self_signed_over(Arc::new(r.c), &id_c, path).unwrap();
    let a = QuicClient::new_peer_relayed_over(Arc::new(r.a), &id_a, r.mtu).unwrap();
    let _listener = tokio::spawn(async move {
        let incoming = c.endpoint.accept().await?;
        incoming.await.ok()
    });
    let connecting = a
        .endpoint
        .connect(PEER_RELAY_REMOTE_ADDR, "localhost")
        .unwrap();
    let dialled = tokio::time::timeout(Duration::from_secs(5), connecting).await;
    assert!(
        !matches!(dialled, Ok(Ok(_))),
        "no connection forms over altered datagrams"
    );
}
