//! When a WebRTC pair keeps a standby, and on what.

use std::time::{Duration, SystemTime};

use citadel_wire::udp_traversal::turn_relay::{TurnPolicy, TurnRelayConfig, TurnServerCredential};
use embedded_semver::prelude::*;

use super::super::p2p_plan::plan_p2p;
use super::super::webrtc_path::proof::PeerProof;
use super::*;

fn at(patch: usize) -> Option<u32> {
    Some(Semver::new(0, 12, patch).to_u32().unwrap())
}

const WEBRTC: PathTransport = PathTransport::WebRtc {
    proof: PeerProof::Certificates,
    files_on_relay: true,
};

fn turn() -> TurnRelayConfig {
    // Test value (PCND): an expiry far past the test's clock.
    let expires = SystemTime::now() + Duration::from_secs(3_600);
    let server =
        TurnServerCredential::new("turn:relay.example.net:3478", "u", "p", Some(expires)).unwrap();
    TurnRelayConfig::new(vec![server], TurnPolicy::Fallback)
}

#[test]
fn only_a_webrtc_pair_whose_ends_are_both_at_the_gate_exchanges() {
    let gate = at(usize::from(WEBRTC_STANDBY_SINCE.2));
    let below = at(usize::from(WEBRTC_STANDBY_SINCE.2) - 1);
    assert!(exchanges_between(&WEBRTC, gate, gate));
    assert!(
        !exchanges_between(&WEBRTC, gate, below),
        "the peer is older"
    );
    assert!(
        !exchanges_between(&WEBRTC, below, gate),
        "this end is older"
    );
    assert!(
        !exchanges_between(&WEBRTC, gate, None),
        "the peer said nothing"
    );
    let quic = PathTransport::Quic {
        proof: PeerProof::Certificates,
    };
    assert!(
        !exchanges_between(&quic, gate, gate),
        "a QUIC pair has moves"
    );
}

/// From 0.12.18, the release that opens volunteer relaying, a WebRTC pair of this release keeps a
/// standby with its peer; an older or silent peer, or a QUIC pair, does not.
#[test]
fn a_webrtc_pair_of_this_release_keeps_a_standby() {
    let gate = usize::from(WEBRTC_STANDBY_SINCE.2);
    assert!(exchanges(&WEBRTC, at(gate)));
    assert!(!exchanges(&WEBRTC, at(gate - 1)), "the peer is older");
    assert!(!exchanges(&WEBRTC, None), "the peer said nothing");
    let quic = PathTransport::Quic {
        proof: PeerProof::Certificates,
    };
    assert!(!exchanges(&quic, at(gate)), "a QUIC pair has moves");
}

#[test]
fn a_standby_is_planned_on_the_relays_alone() {
    let plan = plan_p2p(false, Some(turn()));
    assert!(plan.tries(PathStage::Direct) && plan.tries(PathStage::Turn));
    let standby = standby_plan(&plan).expect("a relay step");
    assert!(standby.tries(PathStage::Turn));
    assert!(!standby.tries(PathStage::Direct));
    assert!(standby_plan(&plan_p2p(false, None)).is_none(), "no relay");
}

#[test]
fn only_a_direct_route_is_kept_a_relayed_standby() {
    assert!(wants(P2pPath::Direct, true));
    assert!(!wants(P2pPath::Direct, false), "no relay to keep it on");
    assert!(!wants(P2pPath::Turn, true), "already relayed");
    assert!(!wants(P2pPath::ServerRelay, true));
}
