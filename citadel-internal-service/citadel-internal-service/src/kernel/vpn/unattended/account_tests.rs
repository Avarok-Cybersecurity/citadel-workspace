use super::*;

fn connect_failure(reason_code: Option<FailureReason>) -> InternalServiceResponse {
    InternalServiceResponse::ConnectFailure(
        ConnectFailure::new(0, None, "refused".into(), false).because(reason_code),
    )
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

/// A sign-in again after an outage never registers: this agent held the account, so one it does
/// not hold now was taken away here.
/// Control: drop `if !held` from `next` and the account is registered a second time.
#[test]
fn only_a_first_sign_in_may_register() {
    assert_eq!(next(SignedIn::NotHeld, false), Step::Register);
    assert!(matches!(
        next(SignedIn::NotHeld, true),
        Step::Halt(Halt::Final(_))
    ));
}

/// Control: read every failure as `Unreachable` and a refused account is asked for ever.
#[test]
fn an_unreachable_server_is_asked_again_and_a_refusal_is_not() {
    let failure = |retryable| {
        let failure = ConnectFailure::new(0, None, "why".into(), retryable);
        next(
            signed_in(InternalServiceResponse::ConnectFailure(failure)),
            true,
        )
    };
    let not_now = Halt::NotNow("signing in failed: why".into());
    assert_eq!(failure(true), Step::Halt(not_now));
    let refused = Halt::Final("signing in was refused: why".into());
    assert_eq!(failure(false), Step::Halt(refused));
}
