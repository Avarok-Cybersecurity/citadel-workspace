//! A browser volunteer forwards a tunnel between two peers over real in-page WebRTC connections.
//!
//! The forwarder is the production hub, each peer joined by the production serve loop over a
//! WebRTC datagram channel framed as a proven route's is. The test plays A and C: their control
//! messages, and their own ends of the two connections, where the tunnel frames go in and come out.
//!
//! Runs on a page, the only realm with `RTCPeerConnection`, under `localhost-testing`:
//! `ci/browser-store-test.sh`.
#![cfg(all(target_family = "wasm", feature = "localhost-testing"))]

use std::future::Future;
use std::time::Duration;

use citadel_sdk::prelude::volunteer_relay::frame::{classify, encode_tunnel, Framed};
use citadel_sdk::prelude::volunteer_relay::{VolunteerControl, VolunteerEvent};
use citadel_sdk::prelude::*;
use futures::FutureExt;
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

const A: u64 = 1;
const B: u64 = 2;
const C: u64 = 3;
/// Test bound: the hub samples its pairs every 2 s, so both adverts are out within a few samples.
const BOUND: Duration = Duration::from_secs(20);

async fn bounded<T>(what: &str, fut: impl Future<Output = T>) -> T {
    futures::select! {
        out = fut.fuse() => out,
        _ = citadel_io::time::sleep(BOUND).fuse() => panic!("{what}: not within {BOUND:?}"),
    }
}

/// Each candidate a description offers, as `typ/address kind`: an mDNS name the engine must
/// resolve, or a literal address. Named in a timeout, it says which the two ends had to meet on.
fn candidates(description: &SessionDescription) -> Vec<String> {
    let lines = description.sdp.lines().filter_map(|l| l.strip_prefix("a="));
    let trickled = description
        .ice_candidates
        .iter()
        .map(|c| c.candidate.as_str());
    lines
        .chain(trickled)
        .filter(|c| c.starts_with("candidate:"))
        .map(|c| {
            let fields: Vec<&str> = c.split_whitespace().collect();
            let address = fields.get(4).copied().unwrap_or("");
            let kind = if address.ends_with(".local") {
                "mdns"
            } else if address.contains(':') {
                "ipv6"
            } else {
                "ipv4"
            };
            let typ = fields
                .iter()
                .skip_while(|f| **f != "typ")
                .nth(1)
                .copied()
                .unwrap_or("?");
            format!("{typ}/{kind}")
        })
        .collect()
}

/// The TURN server given to a runner whose browser gathers no candidate of its own (WebKit on the
/// hosted macOS runner; `ci/turn-for-browser-tests.sh`), read when the test is built. Test default
/// (PCND): none, for the engines that pair over their own host candidates within the page.
fn ice_servers() -> Vec<IceServerConfig> {
    let Some(url) = option_env!("CITADEL_TEST_TURN_URL") else {
        return vec![];
    };
    vec![IceServerConfig {
        urls: vec![url.into()],
        username: option_env!("CITADEL_TEST_TURN_USER").map(Into::into),
        credential: option_env!("CITADEL_TEST_TURN_PASSWORD").map(Into::into),
    }]
}

/// Two in-page peer connections joined to each other, and each end's datagram channel. The
/// connections are returned too: dropping one releases it.
async fn connection(what: &str) -> ([Box<dyn RtcPeer>; 2], RtcChannel, RtcChannel) {
    let spec = |role| RtcPeerSpec {
        ice_servers: ice_servers(),
        role,
        unreliable: true,
        gather_deadline: citadel_types::proto::timing::ICE_GATHER_DEADLINE,
    };
    let near = PageRtcHost
        .create_peer(spec(RtcRole::Initiator))
        .expect("peer");
    let far = PageRtcHost
        .create_peer(spec(RtcRole::Responder))
        .expect("peer");
    let offer = bounded(what, near.create_offer()).await.expect("offer");
    let offered = candidates(&offer);
    let answer = bounded(what, far.accept_offer(offer))
        .await
        .expect("answer");
    let answered = candidates(&answer);
    bounded(what, near.apply_answer(answer))
        .await
        .expect("applied");
    let seen = format!("{what} (offered {offered:?}, answered {answered:?})");
    let (at_near, at_far) = bounded(
        &seen,
        futures::future::join(
            near.open_channel(RtcChannelKind::Unreliable),
            far.open_channel(RtcChannelKind::Unreliable),
        ),
    )
    .await;
    let channels = (at_near.expect("near channel"), at_far.expect("far channel"));
    ([near, far], channels.0, channels.1)
}

async fn advert(peer: &mut ProbePeer) {
    loop {
        match peer.recv().await.expect("the pair is up") {
            VolunteerControl::Advert(_) => return,
            _ => continue,
        }
    }
}

/// The next tunnel frame `channel` carries, as (tid, payload).
async fn tunnel_frame(channel: &mut RtcChannel) -> (u32, Vec<u8>) {
    loop {
        match channel.events.recv().await.expect("the channel is open") {
            RtcChannelEvent::Message(data) => match classify(&data) {
                Framed::Tunnel { tid, payload, vpn } => {
                    assert!(!vpn, "a plain tunnel frame came back marked as VPN");
                    return (tid, payload.to_vec());
                }
                _ => continue,
            },
            other => panic!("the channel ended: {other:?}"),
        }
    }
}

fn send_tunnel(channel: &RtcChannel, tid: u32, payload: &[u8]) {
    let mut frame = Vec::new();
    encode_tunnel(tid, payload, &mut frame);
    channel.sender.send(&frame).expect("sent");
}

struct Tunnel {
    tid_a: u32,
    tid_c: u32,
}

/// A asks B for a tunnel to C; C accepts. Asserts each step of the exchange.
async fn open_tunnel(b: &mut ForwarderProbe, a: &mut ProbePeer, c: &mut ProbePeer) -> Tunnel {
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    a.send(VolunteerControl::TunnelRequest {
        req_id: 7,
        target: C,
        classes,
        est_kbps: 64,
        nonce: [9; 32],
    });
    let (offer_id, tid_c) = match c.recv().await.expect("an offer") {
        VolunteerControl::TunnelOffer {
            offer_id,
            from,
            nonce,
            tid,
            ..
        } => {
            assert_eq!(
                (from, nonce),
                (A, [9; 32]),
                "the offer names A and carries its nonce"
            );
            (offer_id, tid)
        }
        other => panic!("C was offered nothing: {other:?}"),
    };
    c.send(VolunteerControl::TunnelAccept { offer_id });
    let tid_a = loop {
        match a.recv().await.expect("ready") {
            VolunteerControl::TunnelReady { req_id, tid, .. } => {
                assert_eq!(req_id, 7, "the ready answers A's request");
                break tid;
            }
            VolunteerControl::Advert(_) => continue,
            other => panic!("A's request was not served: {other:?}"),
        }
    };
    loop {
        match b.next_report().await {
            VolunteerReport::Event(VolunteerEvent::TunnelOpened { .. }) => break,
            _ => continue,
        }
    }
    Tunnel { tid_a, tid_c }
}

#[wasm_bindgen_test]
async fn a_browser_forwards_a_tunnel_over_two_webrtc_connections() {
    // A node runs its tasks in a LocalSet, as the hub's driver and each pair's loop do.
    citadel_io::tokio::task::LocalSet::new()
        .run_until(forwards_a_tunnel())
        .await
}

async fn forwards_a_tunnel() {
    let mut b = ForwarderProbe::start(B);
    let (_ab, mut at_a, b_for_a) = connection("A's connection").await;
    let (_cb, mut at_c, b_for_c) = connection("C's connection").await;
    let mut a = b.join(A, b_for_a);
    let mut c = b.join(C, b_for_c);
    bounded("B offers itself to A", advert(&mut a)).await;
    bounded("B offers itself to C", advert(&mut c)).await;
    let t = bounded("the tunnel opens", open_tunnel(&mut b, &mut a, &mut c)).await;

    send_tunnel(&at_a, t.tid_a ^ 0xffff, b"no such tunnel");
    send_tunnel(&at_a, t.tid_a, b"from A");
    let at_c_got = bounded("A's frame reaches C", tunnel_frame(&mut at_c)).await;
    assert_eq!(
        at_c_got,
        (t.tid_c, b"from A".to_vec()),
        "only the tunnel's frame crosses B, carrying C's tid"
    );

    send_tunnel(&at_c, t.tid_c, b"from C");
    let at_a_got = bounded("C's frame reaches A", tunnel_frame(&mut at_a)).await;
    assert_eq!(
        at_a_got,
        (t.tid_a, b"from C".to_vec()),
        "and back, carrying A's tid"
    );
}
