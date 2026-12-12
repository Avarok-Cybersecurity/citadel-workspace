//! A session an enrolled device can bring back with its own key, and what is said when the
//! server will not take it.

use super::attempt::{refused, sign_in_again, DEVICE_REFUSED};
use super::policy::{classify, FailureKind, GiveUp, Next, SERVER_RECONNECT};
use super::Reauth;
use crate::kernel::sign_in::KEY_REAUTH;
use citadel_internal_service_types::FailureReason;
use citadel_io::ErrorCode;
use citadel_sdk::prelude::{AuthenticationRequest, SecBuffer};
use citadel_user::device_roster::DeviceSignIn;
use std::time::Duration;

fn device() -> Reauth {
    Reauth::Device(DeviceSignIn::generate([7; 16]))
}

/// Control: answer `Err` for `Reauth::Device` in `sign_in_again`.
#[test]
fn the_devices_key_is_the_only_factor_offered() {
    let request = sign_in_again("alice".into(), &device()).expect("no user is needed");
    let AuthenticationRequest::SignIn { factors, .. } = request else {
        panic!("a device signs in with factors");
    };
    assert!(factors.device.is_some() && factors.password.is_none());
}

/// Controls: take a code out of `REFUSALS`, and a removed device retries for ten minutes; word
/// it as any refused sign-in, and the person is told a password changed.
#[test]
fn a_device_the_server_refuses_stops_at_once_and_says_so() {
    for code in [ErrorCode::PreconnectRefused, ErrorCode::PqSignInFailed] {
        let words = code.raw_string().to_string();
        let kind = classify(ErrorCode::Generic, &words);
        assert_eq!(kind, FailureKind::Refused, "{code:?}");
        let next = SERVER_RECONNECT.after_failure(0, Duration::ZERO, kind);
        assert_eq!(next, Next::GiveUp(GiveUp::Refused));
        let told = refused(&device(), ErrorCode::Generic, words);
        assert_eq!(told, (DEVICE_REFUSED.to_string(), None), "{code:?}");
    }
}

/// Control: take `DeviceSignInNeedsMoreFactors` out of `REFUSALS`.
#[test]
fn an_account_that_now_asks_for_both_factors_says_a_key_is_needed() {
    let words = ErrorCode::DeviceSignInNeedsMoreFactors
        .raw_string()
        .to_string();
    assert_eq!(classify(ErrorCode::Generic, &words), FailureKind::Refused);
    let told = refused(&device(), ErrorCode::Generic, words);
    assert_eq!(told, (KEY_REAUTH.to_string(), None));
}

#[test]
fn a_password_session_keeps_its_own_words() {
    let password = Reauth::Password(SecBuffer::from("pw"));
    let words = ErrorCode::PqSignInFailed.raw_string().to_string();
    let told = refused(&password, ErrorCode::Generic, words.clone());
    assert_eq!(told, (words, Some(FailureReason::SignInRefused)));
}
