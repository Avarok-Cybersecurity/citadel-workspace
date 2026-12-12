//! What a step-up's answer says about a window's proof.

use super::*;
use citadel_io::error;

/// As the SDK's `unexpected` carries a server's refusal: its text, under one code.
fn refused_by_the_server(refusal: NetworkError) -> NetworkError {
    error!(ErrorCode::PqSignInPolicy, refusal.into_string())
}

#[test]
fn a_failed_proof_is_a_refusal_whether_or_not_a_password_was_recorded() {
    for recorded in [true, false] {
        let err = refused_by_the_server(error!(ErrorCode::PqSignInFailed));
        assert_eq!(verdict_of(err, recorded), Verdict::Refused);
    }
}

#[test]
fn a_key_the_window_cannot_offer_is_named() {
    let err = error!(ErrorCode::PqSignInFactorMissing, "a security key channel");
    assert_eq!(verdict_of(err, false), Verdict::KeyNeeded);
}

/// Control: map every other error to `Refused`, and a server that never judged the password
/// is reported as a wrong password.
#[test]
fn an_answer_about_something_else_is_not_a_wrong_password() {
    for err in [
        refused_by_the_server(error!(ErrorCode::StateImplicatedCidNotLoaded)),
        error!(ErrorCode::RemoteKernelStreamDied, "sign-in management"),
    ] {
        assert_eq!(verdict_of(err, false), Verdict::Unchecked(NO_ANSWER.into()));
    }
}

#[test]
fn a_password_other_than_the_recorded_one_is_still_refused_when_nobody_answers() {
    assert_eq!(unjudged(true, LINK_DOWN.into()), Verdict::Refused);
    assert_eq!(
        unjudged(false, LINK_DOWN.into()),
        Verdict::Unchecked(LINK_DOWN.into())
    );
}
