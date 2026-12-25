use super::*;

fn connect_failure(reason_code: Option<FailureReason>) -> InternalServiceResponse {
    InternalServiceResponse::ConnectFailure(ConnectFailure {
        cid: 0,
        message: "refused".into(),
        request_id: None,
        reason_code,
        admission_challenge: None,
    })
}

#[test]
fn only_an_account_this_agent_does_not_hold_may_be_registered() {
    assert_eq!(
        signed_in(connect_failure(Some(FailureReason::NoSuchAccount))),
        SignedIn::NotHeld
    );
    assert_eq!(
        signed_in(connect_failure(Some(FailureReason::AccountOnAnotherServer))),
        SignedIn::Refused("refused".into())
    );
    assert_eq!(
        signed_in(connect_failure(None)),
        SignedIn::Refused("refused".into())
    );
}

#[test]
fn a_refused_registration_says_why() {
    let refused = InternalServiceResponse::RegisterFailure(RegisterFailure {
        cid: 0,
        message: "an invite is required".into(),
        request_id: None,
        reason_code: None,
        admission_challenge: None,
        held_for_server: None,
    });
    assert_eq!(registered(refused), Err("an invite is required".into()));
}

#[test]
fn a_refused_deregistration_says_why() {
    let refused = InternalServiceResponse::DeregisterFailure(DeregisterFailure {
        cid: 7,
        message: "not confirmed".into(),
        request_id: None,
    });
    assert_eq!(deregistered(refused), Err("not confirmed".into()));
}
