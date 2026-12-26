//! "Test connection" uses the account's TURN credentials from this computer: own windows only.
use super::{gate_decision, refusal_response, requires_owned_session, GateDecision, REFUSED};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, TurnTestRefusal,
};
use uuid::Uuid;

fn test_turn_server(request_id: Uuid) -> InternalServiceRequest {
    InternalServiceRequest::TestTurnServer {
        request_id,
        cid: 7,
        server_id: "s-1".into(),
    }
}

#[test]
fn testing_a_turn_server_needs_a_session_the_caller_owns() {
    let request = test_turn_server(Uuid::new_v4());
    assert_eq!(request.session_cid(), Some(7));
    assert!(requires_owned_session(&request));
    assert!(matches!(
        gate_decision(&request, None),
        GateDecision::Refuse { .. }
    ));
    assert!(matches!(
        gate_decision(&request, Some(false)),
        GateDecision::Refuse { .. }
    ));
    assert_eq!(gate_decision(&request, Some(true)), GateDecision::Proceed);
}

/// The settings page is waiting on this server's row: it is told why, not left to time out.
#[test]
fn a_refused_turn_test_is_answered_with_its_own_request_id_and_server() {
    let request_id = Uuid::new_v4();
    let answer =
        refusal_response(&test_turn_server(request_id), Uuid::new_v4(), REFUSED).expect("answer");
    match answer.response {
        InternalServiceResponse::TurnTestFailure(f) => assert_eq!(
            (f.request_id, f.cid, f.server_id.as_str(), f.refusal),
            (Some(request_id), 7, "s-1", TurnTestRefusal::Session)
        ),
        other => panic!("wrong response shape: {other:?}"),
    }
}
