//! `RecoveryRoot` behind the ownership gate.
use super::{gate_decision, refusal_response, GateDecision, REFUSED};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use uuid::Uuid;

/// The page waits on this answer before it offers a new phrase: it is told that the state cannot
/// be told, and why.
#[test]
fn a_refused_recovery_root_is_answered_without_a_state_and_with_the_reason() {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::RecoveryRoot { request_id, cid: 7 };
    assert!(matches!(
        gate_decision(&request, Some(false)),
        GateDecision::Refuse { .. }
    ));
    let answer = refusal_response(&request, Uuid::new_v4(), REFUSED).expect("answer");
    match answer.response {
        InternalServiceResponse::RecoveryRoot(told) => assert_eq!(
            (
                told.request_id,
                told.cid,
                told.state,
                told.message.as_deref()
            ),
            (Some(request_id), 7, None, Some(REFUSED))
        ),
        other => panic!("wrong response shape: {other:?}"),
    }
}
