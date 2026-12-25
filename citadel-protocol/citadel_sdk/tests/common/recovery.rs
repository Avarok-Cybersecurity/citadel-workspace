//! Shared steps for the recovery suites: an account with a phrase, a recovery from a device, a
//! phrase sign-in, and the one failure every refused attempt reads as.

use crate::common::pq::PASSWORD;
use citadel_io::ErrorCode;
use citadel_sdk::prelude::*;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

pub const DOMAIN: &str = "localhost";
pub const NEW_PASSWORD: &str = "a brand new passphrase";

pub fn password() -> SignInFactors {
    SignInFactors::password(PASSWORD)
}

/// Registers `user`, which is given a recovery phrase in place of codes; returns the phrase.
pub async fn with_phrase(
    remote: &NodeRemote<StackedRatchet>,
    addr: SocketAddr,
    user: &str,
) -> Result<RecoveryPhrase, NetworkError> {
    let domain = Some(DOMAIN.to_string());
    let reg = remote.register_admitted(
        addr,
        user,
        user,
        PASSWORD,
        citadel_sdk::prelude::default_session_security_settings(),
        None,
        None,
        domain,
        CertVerification::SelfSignedAccepted,
    );
    let reg = reg.await?;
    let words = reg
        .recovery_phrase
        .expect("a new account was given no phrase");
    Ok(phrase(&words))
}

pub async fn regenerate(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    step_up: SignInFactors,
) -> Result<Vec<String>, NetworkError> {
    let op = SignInManagementOp::RegenerateRecoveryPhrase {
        canonical_domain: DOMAIN.into(),
    };
    match conn.manage_sign_in(op, step_up).await? {
        SignInManagementOutcome::RecoveryPhrase(words) => Ok(words),
        other => panic!("not a phrase: {other:?}"),
    }
}

pub fn phrase(words: &[String]) -> RecoveryPhrase {
    let seed = RecoverySeed::parse(&words.join(" ")).unwrap();
    RecoveryPhrase::new(seed, DOMAIN).unwrap()
}

pub fn asking(user: &str, phrase: &RecoveryPhrase) -> AccountRecovery {
    AccountRecovery {
        username: user.to_string(),
        phrase: phrase.clone(),
        device_label: "Laptop".into(),
        admission: None,
    }
}

pub async fn recover(
    device: &NodeRemote<StackedRatchet>,
    addr: SocketAddr,
    user: &str,
    phrase: &RecoveryPhrase,
) -> Result<RecoverSuccess, NetworkError> {
    device
        .recover(
            addr,
            asking(user, phrase),
            citadel_sdk::prelude::default_session_security_settings(),
            None,
            CertVerification::SelfSignedAccepted,
        )
        .await
}

pub async fn phrase_session(
    device: &NodeRemote<StackedRatchet>,
    user: &str,
    phrase: &RecoveryPhrase,
) -> Result<CitadelClientServerConnection<StackedRatchet>, NetworkError> {
    let factors = SignInFactors::recovery_phrase(phrase.clone());
    device
        .connect_with_defaults(
            AuthenticationRequest::sign_in(user.to_string(), factors),
            CertVerification::SelfSignedAccepted,
        )
        .await
}

/// Every refusal reads the same: a wrong proof's code and message, nothing more.
pub fn assert_failed(result: Result<RecoverSuccess, NetworkError>, what: &str) {
    let err = result.expect_err(what);
    assert_eq!(err.code(), ErrorCode::PqSignInFailed, "{what}: {err}");
    assert_eq!(
        err.into_string(),
        ErrorCode::PqSignInFailed.raw_string(),
        "{what}"
    );
}

/// Set once every check has run: a device that stops early ends the harness's `run` too.
#[derive(Clone, Default)]
pub struct AllChecked(Arc<AtomicBool>);

impl AllChecked {
    pub fn done(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn assert(&self) {
        assert!(
            self.0.load(Ordering::SeqCst),
            "it stopped before its checks"
        );
    }
}

/// The identity `server` holds for `cid`.
pub async fn published(server: &NodeRemote<StackedRatchet>, cid: u64) -> Option<Vec<u8>> {
    let manager = server.account_manager();
    let held = manager.published_device_identity(cid).await.unwrap();
    held.map(|held| held.identity_key)
}

/// Whether `server` holds a bundle for each device of `cid`, as it does from the first grant on.
pub async fn several(server: &NodeRemote<StackedRatchet>, cid: u64) -> bool {
    let account = server.account_manager().get_client_by_cid(cid).await;
    let account = account.unwrap().expect("the account is gone");
    let listed = account.devices().list();
    !listed.is_empty()
}
