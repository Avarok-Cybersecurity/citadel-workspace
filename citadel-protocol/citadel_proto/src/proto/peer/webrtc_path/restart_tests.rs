//! What the two ends of a pair say to each other to start ICE again, over a real coordination
//! endpoint; the paths under them answer from a script.

use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use citadel_io::tokio;
use citadel_io::tokio::sync::mpsc::unbounded_channel;
use citadel_wire::udp_traversal::turn_relay::{TurnPolicy, TurnRelayConfig, TurnServerCredential};
use netbeam::sync::test_utils::create_streams_with_addrs;

use super::*;
use crate::proto::peer::p2p_plan::plan_p2p;
use crate::proto::peer::webrtc_path::proof::PeerProof;
use crate::proto::peer::webrtc_path::restart_ask::Why;

const SILENT: Why = Why::Silent {
    patience: Duration::from_secs(1),
};
/// The test's path certificates, by end and path.
const ALICE: [u8; 2] = [0xa1, 0xa2];
const BOB: [u8; 2] = [0xb1, 0xb2];

fn sdp(what: &str, certificate: u8) -> SessionDescription {
    let digest = vec![format!("{certificate:02X}"); 32].join(":");
    SessionDescription {
        sdp: format!("s={what}\r\na=fingerprint:sha-256 {digest}\r\n"),
        ice_candidates: vec![],
    }
}

fn plan() -> P2pPlan {
    // Test value (PCND): an expiry far past the test's clock.
    let expires = SystemTime::now() + Duration::from_secs(3_600);
    let server =
        TurnServerCredential::new("turn:relay.example.net:3478", "u", "p", Some(expires)).unwrap();
    let turn = TurnRelayConfig::new(vec![server], TurnPolicy::Fallback);
    plan_p2p(false, Some(turn))
}

type Said = Arc<Mutex<Vec<String>>>;

/// A path of an end whose certificate on it is `own`, to a peer that presents `peer`.
fn path(own: u8, peer: u8, relay_only: bool, said: &Said) -> RestartLink {
    let (steps, mut asked) = unbounded_channel();
    let said = said.clone();
    tokio::spawn(async move {
        while let Some(step) = asked.recv().await {
            let heard = |what: String| said.lock().unwrap().push(what);
            match step {
                RestartStep::Offer { ice, reply } => {
                    heard(format!("offer {own:x} relay_only={}", ice.relay_only));
                    let _ = reply.send(Ok(sdp("offer", own)));
                }
                RestartStep::Accept { reply, .. } => {
                    heard(format!("accept {own:x}"));
                    let _ = reply.send(Ok(sdp("answer", own)));
                }
                RestartStep::Finish { reply, .. } => {
                    heard(format!("finish {own:x}"));
                    let _ = reply.send(Ok(()));
                }
            }
        }
    });
    RestartLink {
        peer_certificate: [peer; 32],
        relay_only,
        steps,
    }
}

const WEBRTC: PathTransport = PathTransport::WebRtc {
    proof: PeerProof::Certificates,
    files_on_relay: false,
};

/// Both ends run on `alice` and `bob` until `alice` or `bob` was asked `asks` times and answered;
/// what each path was then asked to do.
async fn restarted(
    alice: impl Fn(&Said) -> Vec<RestartLink>,
    bob: impl Fn(&Said) -> Vec<RestartLink>,
    ask: impl Fn(&P2pPathCell, &P2pPathCell) -> bool,
) -> Vec<String> {
    let (bobs, alices) = create_streams_with_addrs().await;
    let said = Said::default();
    let (alice, bob) = (alice(&said), bob(&said));
    let cells = [P2pPathCell::server_relayed(), P2pPathCell::server_relayed()];
    let end = |app, cell, offers, links: Vec<RestartLink>| Restarts {
        app,
        cell,
        peer_cid: 7,
        offers,
        plan,
        links: move || links.clone(),
        look_at_server: || {},
    };
    let own = Some(*PROTOCOL_VERSION);
    let (a, b) = (
        end(&alices, &cells[0], true, alice).carry(&WEBRTC, own),
        end(&bobs, &cells[1], false, bob).carry(&WEBRTC, own),
    );
    assert!(ask(&cells[0], &cells[1]));
    // The two never end; what they did is read once nothing more is said.
    let _ = tokio::time::timeout(Duration::from_millis(700), async { tokio::join!(a, b) }).await;
    let mut said = said.lock().unwrap().clone();
    said.sort();
    said
}

#[tokio::test]
async fn either_end_asks_and_every_path_of_the_pair_starts_again() {
    for alice_asks in [true, false] {
        let said = restarted(
            |said| {
                vec![
                    path(ALICE[0], BOB[0], false, said),
                    path(ALICE[1], BOB[1], true, said),
                ]
            },
            // The other way round: paths are told apart by their certificates, not their order.
            |said| {
                vec![
                    path(BOB[1], ALICE[1], true, said),
                    path(BOB[0], ALICE[0], false, said),
                ]
            },
            |a, b| {
                if alice_asks { a } else { b }
                    .move_slot()
                    .restart()
                    .ask(SILENT)
            },
        )
        .await;
        let wanted = [
            "accept b1",
            "accept b2",
            "finish a1",
            "finish a2",
            "offer a1 relay_only=false",
            "offer a2 relay_only=true",
        ];
        assert_eq!(said, wanted, "alice asks: {alice_asks}");
    }
}

#[tokio::test]
async fn a_path_only_one_end_still_has_is_left_out() {
    let said = restarted(
        |said| {
            vec![
                path(ALICE[0], BOB[0], false, said),
                path(ALICE[1], BOB[1], true, said),
            ]
        },
        |said| vec![path(BOB[1], ALICE[1], true, said)],
        |a, _| a.move_slot().restart().ask(SILENT),
    )
    .await;
    assert!(!said
        .iter()
        .any(|did| did == "finish a1" || did == "accept b1"));
    assert!(said.iter().any(|did| did == "finish a2"), "{said:?}");
}

#[tokio::test]
async fn a_description_by_another_certificate_is_put_on_no_path() {
    let said = restarted(
        |said| vec![path(ALICE[0], BOB[0], false, said)],
        // Bob's path knows Alice by another certificate than she names.
        |said| vec![path(BOB[0], ALICE[1], false, said)],
        |a, _| a.move_slot().restart().ask(SILENT),
    )
    .await;
    assert_eq!(said, ["offer a1 relay_only=false"]);
}

#[test]
fn only_a_webrtc_pair_whose_ends_both_know_how_starts_again() {
    let version = |patch| {
        use embedded_semver::prelude::*;
        Some(Semver::new(0, 12, patch).to_u32().unwrap())
    };
    let (new, old) = (version(20), version(19));
    assert!(restarts_between(&WEBRTC, new, new));
    assert!(!restarts_between(&WEBRTC, new, old));
    assert!(!restarts_between(&WEBRTC, old, new));
    assert!(!restarts_between(&WEBRTC, new, None));
    assert!(!restarts_between(&PathTransport::Nothing, new, new));
}
