//! The candidate loop against an `add` that refuses one candidate, as WebKitGTK refused a port it
//! called invalid. Why a closure for the browser: native has no RTCPeerConnection; the real one is
//! exercised end to end by the p2p-direct browser runs.

use super::rtc_candidates::{add_each, candidate_kind};
use crate::proto::peer::peer_crypt::IceCandidateData;
use citadel_io::tokio;

fn wire(candidate: &str) -> IceCandidateData {
    IceCandidateData {
        candidate: candidate.to_string(),
        sdp_mid: Some("0".to_string()),
        sdp_mline_index: Some(0),
    }
}

#[tokio::test]
async fn a_refused_candidate_is_skipped_and_every_other_added() {
    let bad = "candidate:2 1 TCP 9 203.0.113.7 0 typ host tcptype active";
    let good = "candidate:1 1 udp 9 10.0.0.1 5000 typ host";
    let also = "candidate:3 1 udp 9 10.0.0.2 5001 typ relay";
    let mut added = Vec::new();
    let refused = add_each(&[wire(good), wire(bad), wire(also)], |c| {
        let outcome = match c.candidate == bad {
            true => Err("OperationError".to_string()),
            false => {
                added.push(c.candidate.clone());
                Ok(())
            }
        };
        async move { outcome }
    })
    .await;
    assert_eq!(added, [good, also]);
    assert_eq!(refused, ["tcp host (OperationError)"]);
    assert!(!refused.concat().contains("203.0.113.7"));
}

#[test]
fn a_candidate_is_described_without_its_address() {
    assert_eq!(
        candidate_kind("a=candidate:1 1 udp 9 10.0.0.1 5000 typ srflx raddr 10.0.0.9 rport 1"),
        "udp srflx"
    );
    assert_eq!(
        candidate_kind("candidate:1 1 10.0.0.1 9 5000 typ 10.0.0.1"),
        "other other"
    );
    assert_eq!(candidate_kind(""), "other other");
}
