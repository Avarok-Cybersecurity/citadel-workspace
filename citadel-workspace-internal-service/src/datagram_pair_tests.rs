//! The pair codec asks the workspace protocol's question and reads its answer, grant and refusal
//! alike; every other frame is unrelated, and so forwarded to the windows.

use crate::datagram_pair::DatagramPairCodecJson;
use citadel_internal_service::kernel::datagram_pairs::{DatagramPairCodec, PairSignal};
use citadel_workspace_types::datagram_pair::DatagramPairGrant;
use citadel_workspace_types::workspace_turn::{WorkspaceTurnRequest, WorkspaceTurnResponse};
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};

fn frame(response: WorkspaceTurnResponse) -> Vec<u8> {
    let response = WorkspaceProtocolResponse::WorkspaceTurn(response);
    serde_json::to_vec(&WorkspaceProtocolPayload::Response(Box::new(response))).unwrap()
}

#[test]
fn the_question_is_the_workspace_protocols() {
    let nonce = "0123456789abcdef0123456789abcdef";
    let bytes = DatagramPairCodecJson
        .seat_query(5, "bob", nonce, Some("turn1"))
        .unwrap();
    let parsed: WorkspaceProtocolPayload = serde_json::from_slice(&bytes).unwrap();
    let WorkspaceProtocolPayload::Request(WorkspaceProtocolRequest::WorkspaceTurn(
        WorkspaceTurnRequest::DatagramPair {
            tag,
            peer,
            nonce: sent,
            relay_id,
        },
    )) = parsed
    else {
        panic!("not the pair question: {parsed:?}");
    };
    assert_eq!(
        (tag, peer.as_str(), sent.as_str(), relay_id.as_deref()),
        (5, "bob", nonce, Some("turn1"))
    );
}

#[test]
fn a_grant_and_a_refusal_are_both_answers() {
    let grant = DatagramPairGrant {
        relay_id: "turn1".into(),
        url: "https://turn1.wt.avarok.net/p/token".into(),
        expires_at: 600,
        renew_by: 480,
    };
    let granted = DatagramPairCodecJson.classify(&frame(WorkspaceTurnResponse::DatagramPair {
        tag: 3,
        grant: Some(grant),
        reason: None,
        refusal: None,
    }));
    let PairSignal::Answer {
        tag: 3,
        grant: Some(read),
    } = granted
    else {
        panic!("{granted:?}");
    };
    assert_eq!((read.relay_id.as_str(), read.renew_by), ("turn1", 480));
    let refused = DatagramPairCodecJson.classify(&frame(WorkspaceTurnResponse::DatagramPair {
        tag: 4,
        grant: None,
        reason: Some("no relay".into()),
        refusal: None,
    }));
    assert_eq!(
        refused,
        PairSignal::Answer {
            tag: 4,
            grant: None
        }
    );
}

#[test]
fn other_frames_are_unrelated() {
    let route = frame(WorkspaceTurnResponse::WebTransportRoute {
        tag: 1,
        route: None,
        reason: None,
    });
    assert_eq!(
        DatagramPairCodecJson.classify(&route),
        PairSignal::Unrelated
    );
    assert_eq!(
        DatagramPairCodecJson.classify(b"{\"DatagramPair\":1}"),
        PairSignal::Unrelated
    );
}
