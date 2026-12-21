//! The relay codec reads only the workspace's `Relays` answer, and maps it whole, credentials
//! included, for the agent's TURN race; everything else is unrelated, and so forwarded.

use crate::workspace_relays::{CitadelRelaysCodec, WorkspaceRelaysCodec};
use citadel_internal_service::kernel::workspace_relays::{RelaySignal, WorkspaceRelayCodec};
use citadel_workspace_types::ice::IceServer;
use citadel_workspace_types::workspace_turn::{
    WorkspaceRelayGrant, WorkspaceTurnRefusal, WorkspaceTurnRequest, WorkspaceTurnResponse,
};
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};

fn frame(response: WorkspaceTurnResponse) -> Vec<u8> {
    let response = WorkspaceProtocolResponse::WorkspaceTurn(response);
    serde_json::to_vec(&WorkspaceProtocolPayload::Response(Box::new(response))).unwrap()
}

fn grant() -> WorkspaceRelayGrant {
    WorkspaceRelayGrant {
        ice_servers: vec![IceServer {
            urls: vec!["turns:relay.example.test:5349?transport=tcp".into()],
            username: Some("1700000600:alice".into()),
            credential: Some("derived".into()),
            label: Some("HQ".into()),
            region: Some("EU".into()),
            priority: Some(0),
            country: Some("DE".into()),
        }],
        expires_at: 1_700_000_600,
        only_ours: true,
    }
}

#[test]
fn a_relays_answer_is_read_whole() {
    let signal = WorkspaceRelaysCodec.classify(&frame(WorkspaceTurnResponse::Relays {
        tag: 9,
        grant: Some(grant()),
        reason: None,
        refusal: None,
    }));
    let RelaySignal::Answer {
        tag: 9,
        grant: Some(relays),
        reason: None,
    } = signal
    else {
        panic!("not read as tag 9's grant: {signal:?}");
    };
    assert_eq!((relays.expires_at, relays.only_ours), (1_700_000_600, true));
    let ice = &relays.ice_servers[0];
    assert_eq!(
        (
            ice.username.as_deref(),
            ice.credential.as_deref(),
            ice.priority
        ),
        (Some("1700000600:alice"), Some("derived"), Some(0))
    );
    // The admin's country reaches the agent's entry, for the network view's flag.
    assert_eq!(ice.country.as_deref(), Some("DE"));
}

#[test]
fn a_refusal_is_an_answer_with_its_reason() {
    let signal = WorkspaceRelaysCodec.classify(&frame(WorkspaceTurnResponse::Relays {
        tag: 3,
        grant: None,
        reason: Some("no TURN servers".into()),
        refusal: Some(WorkspaceTurnRefusal::NoneConfigured),
    }));
    assert_eq!(
        signal,
        RelaySignal::Answer {
            tag: 3,
            grant: None,
            reason: Some("no TURN servers".into())
        }
    );
}

/// Control for the prefilter: frames that are not the answer, including one naming the key in
/// a label, are unrelated.
#[test]
fn other_frames_are_unrelated() {
    // Serialises as `"reason":"Relays"`, so it passes the prefilter and is parsed.
    let listed = frame(WorkspaceTurnResponse::Refused {
        reason: "Relays".into(),
        refusal: WorkspaceTurnRefusal::Internal,
    });
    for other in [listed, b"{\"Relays\":".to_vec(), b"not json".to_vec()] {
        assert_eq!(
            WorkspaceRelaysCodec.classify(&other),
            RelaySignal::Unrelated
        );
    }
}

#[test]
fn the_questions_are_the_workspace_requests_the_kernel_reads() {
    let parse = |bytes: Vec<u8>| match serde_json::from_slice(&bytes).unwrap() {
        WorkspaceProtocolPayload::Request(WorkspaceProtocolRequest::WorkspaceTurn(r)) => r,
        other => panic!("not a workspace TURN request: {other:?}"),
    };
    assert!(matches!(
        parse(WorkspaceRelaysCodec.member_relays_query(5).unwrap()),
        WorkspaceTurnRequest::MemberRelays { tag: 5 }
    ));
    assert!(matches!(
        parse(WorkspaceRelaysCodec.test_relay_query("s-1", 6).unwrap()),
        WorkspaceTurnRequest::TestRelay { id, tag: 6 } if id == "s-1"
    ));
}

/// The agent asks for Citadel's relays with `CitadelRelays`, reads the answer as it reads the
/// workspace's (both arrive as tagged `Relays`), and is never asked to test a server.
#[test]
fn citadels_relays_are_asked_with_their_own_request_and_read_like_the_workspaces() {
    let parse = |bytes: Vec<u8>| match serde_json::from_slice(&bytes).unwrap() {
        WorkspaceProtocolPayload::Request(WorkspaceProtocolRequest::WorkspaceTurn(r)) => r,
        other => panic!("not a workspace TURN request: {other:?}"),
    };
    assert!(matches!(
        parse(CitadelRelaysCodec.member_relays_query(9).unwrap()),
        WorkspaceTurnRequest::CitadelRelays { tag: 9 }
    ));
    assert!(CitadelRelaysCodec.test_relay_query("s-1", 6).is_err());
    let answer = frame(WorkspaceTurnResponse::Relays {
        tag: 9,
        grant: None,
        reason: Some("none".into()),
        refusal: None,
    });
    assert_eq!(
        CitadelRelaysCodec.classify(&answer),
        WorkspaceRelaysCodec.classify(&answer)
    );
}
