//! Post-quantum sign-in at the agent (Citadel-Protocol 0.12): the factors a window offers, the
//! security-key relay, management of an account's factors, and the recovery session's limits.
//!
//! The SDK does the cryptography. The agent's part is the boundary: it relays the key touch
//! only a browser can perform, keeps the handle `manage_sign_in` needs, and refuses what a
//! recovery session may not do with an answer instead of the silence the server would give.

pub(crate) mod factors;
pub(crate) mod key_relay;
mod key_wire;
pub(crate) mod phrase;
pub(crate) mod proof;
pub(crate) mod reauth_change;
#[cfg(test)]
mod reauth_change_resume_tests;
pub(crate) mod recovery;
pub(crate) mod window;

use crate::kernel::negotiation::{self, Sent};
use crate::kernel::p2p_kex::standing::Standing;
use crate::kernel::reconnect::Reauth;
use crate::kernel::{CitadelWorkspaceService, Connection};
use citadel_internal_service_types::{
    AdmissionChallengeWire, AdmissionProviderWire, FailureReason,
};
use citadel_sdk::prelude::{
    challenge_of, AdmissionProvider, CitadelClientServerConnection, NetworkError,
    PeerChannelRecvHalf, PeerChannelSendHalf, Ratchet, ResumeCredential, SecBuffer, SessionScope,
    UdpChannel,
};
use citadel_user::device_roster::DeviceSignIn;
use std::sync::Arc;
use tokio::sync::oneshot;

/// What a session's sign-in proved, and the SDK handle its management requests go through.
pub(crate) struct SessionSignIn<R: Ratchet> {
    /// The connection the SDK returned, its channel taken by the session's reader and sink.
    /// `manage_sign_in` is defined on it alone.
    pub handle: Arc<CitadelClientServerConnection<R>>,
    pub scope: SessionScope,
    /// A recovery session's phrase, hashed (`credential_fingerprint::of_phrase`): a window that
    /// reloads types it again and has the session back.
    pub opened_by: Option<Vec<u8>>,
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Whether `cid` is a recovery console session (signed in with the phrase or a code).
    pub(crate) fn is_recovery_session(&self, cid: u64) -> bool {
        self.server_connection_map
            .read()
            .get(&cid)
            .is_some_and(|conn| conn.sign_in.scope == SessionScope::Recovery)
    }

    /// Whether session `cid` is a sign-in window's (`Standing::SignInWindow`).
    pub(crate) fn is_sign_in_window(&self, cid: u64) -> bool {
        self.device_standings()
            .is_ok_and(|standings| matches!(standings.get(cid), Some(Standing::SignInWindow(_))))
    }
}

/// A link's own datagram channel, once it arrives; `None` for a link without one.
pub(crate) type ServerDatagrams<R> = Option<oneshot::Receiver<UdpChannel<R>>>;

/// A new link's send and receive halves, the connection kept for management, the lane its Hello
/// went out on, and its datagram channel.
pub(crate) type Opened<R> = (
    PeerChannelSendHalf<R>,
    PeerChannelRecvHalf<R>,
    Arc<CitadelClientServerConnection<R>>,
    Option<Sent<R>>,
    ServerDatagrams<R>,
);

/// Says `says` on the SDK's connection, then splits it, keeping it for management.
pub(crate) fn open<R: Ratchet>(
    mut connected: CitadelClientServerConnection<R>,
    says: &negotiation::Says,
) -> Result<Opened<R>, NetworkError> {
    let datagrams = connected.udp_channel_rx.take();
    let mut channel = connected
        .take_channel()
        .ok_or_else(|| NetworkError::msg("The SDK's connection had no channel"))?;
    let sent = negotiation::open(&mut channel, says, negotiation::Lane::Server);
    let (sink, stream) = channel.split();
    Ok((sink, stream, Arc::new(connected), sent, datagrams))
}

impl<R: Ratchet> Connection<R> {
    /// The datagram channel of the session's link, which carries the VPN and nothing else: a build
    /// without it lets the channel go.
    pub(crate) fn server_datagrams(&self, offered: ServerDatagrams<R>) {
        #[cfg(feature = "vpn")]
        crate::kernel::vpn::tap_udp::tap_server(&self.vpn_taps, offered);
        #[cfg(not(feature = "vpn"))]
        drop(offered);
    }
}

/// What a sign-in that succeeded leaves its session.
pub(crate) struct Kept {
    /// How the session is opened again without its user.
    pub reauth: Reauth,
    /// The password, when it alone proved the sign-in: what the session's fingerprint is made
    /// from (credential_fingerprint.rs). Not kept beyond that beside a resume credential.
    pub proved_alone: Option<SecBuffer>,
}

/// How the session can be opened again without its user. A resume credential the server
/// granted does it for any full sign-in, and replaces the password: the agent then keeps no
/// password at all. Without one, a password-only sign-in is repeated, and otherwise the
/// `device`'s own key signs in, on a device that enrolled in the account: a security key needs a
/// touch, and the recovery phrase is typed by the user.
pub(crate) fn kept(
    scope: SessionScope,
    key_asked: bool,
    password: Option<SecBuffer>,
    granted: Option<ResumeCredential>,
    device: Option<DeviceSignIn>,
) -> Kept {
    let proved_alone = match (scope, key_asked) {
        (SessionScope::Full, false) => password,
        _ => None,
    };
    let reauth = match (scope, granted, &proved_alone) {
        (SessionScope::Recovery, _, _) => Reauth::NeedsUser(RECOVERY_REAUTH),
        (SessionScope::Full, Some(credential), _) => Reauth::Resume(credential),
        (SessionScope::Full, None, Some(password)) => Reauth::Password(password.clone()),
        (SessionScope::Full, None, None) => {
            device.map_or(Reauth::NeedsUser(KEY_REAUTH), Reauth::Device)
        }
    };
    Kept {
        reauth,
        proved_alone,
    }
}

/// The reason a sign-in or registration the server refused carries for the UI, when it has one.
pub(crate) fn failure_reason(code: citadel_io::ErrorCode) -> Option<FailureReason> {
    use citadel_io::ErrorCode;
    match code {
        ErrorCode::PqSignInAdmissionRequired => Some(FailureReason::AdmissionRequired),
        ErrorCode::PqSignInAdmissionFailed => Some(FailureReason::AdmissionFailed),
        ErrorCode::ProtocolVersionUnsupported => Some(FailureReason::ProtocolVersionUnsupported),
        ErrorCode::RevfsSealUnrecognised => Some(FailureReason::RevfsSealUnrecognised),
        ErrorCode::NoWebEndpoint => Some(FailureReason::NoWebEndpoint),
        _ => None,
    }
}

/// The reason a refused management change carries for the UI, when it has one: an
/// `AddSecurityKey` the server cannot take, because it has not enabled security keys (it names
/// no relying party).
pub(crate) fn management_failure_reason(
    adds_a_key: bool,
    code: citadel_io::ErrorCode,
) -> Option<FailureReason> {
    (adds_a_key && matches!(code, citadel_io::ErrorCode::PqSignInUnavailable))
        .then_some(FailureReason::ServerCannotEnrolSecurityKeys)
}

/// The check a refused sign-in or registration asks the window to show, when the server's
/// refusal published one. Public: a site key and the identity the token is bound to.
pub(crate) fn admission_challenge(err: &NetworkError) -> Option<AdmissionChallengeWire> {
    let challenge = challenge_of(err)?;
    let provider = match challenge.provider {
        AdmissionProvider::Turnstile => AdmissionProviderWire::Turnstile,
    };
    Some(AdmissionChallengeWire {
        provider,
        site_key: challenge.site_key.clone(),
        identity: challenge.identity.clone(),
    })
}

pub(crate) const KEY_REAUTH: &str =
    "This account signs in with a security key; sign in again to reconnect";
pub(crate) const RECOVERY_REAUTH: &str =
    "A recovery console session cannot be reconnected; sign in again";

#[cfg(test)]
mod tests {
    use super::*;

    fn is_password(reauth: &Reauth) -> bool {
        matches!(reauth, Reauth::Password(_))
    }

    #[test]
    fn without_a_credential_only_a_password_only_sign_in_reconnects_by_itself() {
        let pw = || Some(SecBuffer::from("pw"));
        let reauth =
            |scope, key_asked, password| kept(scope, key_asked, password, None, None).reauth;
        assert!(is_password(&reauth(SessionScope::Full, false, pw())));
        assert!(
            !is_password(&reauth(SessionScope::Full, true, pw())),
            "a key was touched"
        );
        assert!(
            !is_password(&reauth(SessionScope::Recovery, false, pw())),
            "a recovery phrase"
        );
        assert!(
            !is_password(&reauth(SessionScope::Full, false, None)),
            "no password at all"
        );
    }

    /// Control: prefer the password to the credential, and the agent keeps the password.
    #[tokio::test]
    async fn a_granted_credential_replaces_the_password_for_any_full_sign_in() {
        let pw = || Some(SecBuffer::from("pw"));
        let credential = crate::kernel::resume::test_support::credential(3_600).await;
        let granted = || Some(credential.clone());
        let device = || Some(DeviceSignIn::generate([5; 16]));
        for (key_asked, password) in [(false, pw()), (true, pw()), (true, None)] {
            let kept = kept(SessionScope::Full, key_asked, password, granted(), device());
            assert!(
                matches!(kept.reauth, Reauth::Resume(_)),
                "key asked: {key_asked}"
            );
        }
        let alone = kept(SessionScope::Full, false, pw(), granted(), None);
        assert!(
            alone.proved_alone.is_some(),
            "the fingerprint still has its password"
        );
        let with_key = kept(SessionScope::Full, true, pw(), granted(), None);
        assert!(
            with_key.proved_alone.is_none(),
            "the password did not sign in alone"
        );
        let recovery = kept(SessionScope::Recovery, false, pw(), granted(), None);
        assert!(matches!(
            recovery.reauth,
            Reauth::NeedsUser(RECOVERY_REAUTH)
        ));
    }

    #[test]
    fn a_published_challenge_reaches_the_window_and_an_absent_one_stays_absent() {
        use citadel_sdk::prelude::AdmissionChallenge;
        let refused = || citadel_io::error!(citadel_io::ErrorCode::PqSignInAdmissionRequired);
        let published = refused().with_detail(AdmissionChallenge::turnstile(
            "0x4AAA-site-key",
            Some("acme".to_string()),
        ));
        assert_eq!(
            admission_challenge(&published),
            Some(AdmissionChallengeWire {
                provider: AdmissionProviderWire::Turnstile,
                site_key: "0x4AAA-site-key".to_string(),
                identity: Some("acme".to_string()),
            })
        );
        assert_eq!(admission_challenge(&refused()), None);
    }

    #[test]
    fn only_an_unsendable_key_enrolment_says_the_server_must_be_updated() {
        use citadel_io::ErrorCode;
        assert_eq!(
            management_failure_reason(true, ErrorCode::PqSignInUnavailable),
            Some(FailureReason::ServerCannotEnrolSecurityKeys)
        );
        assert_eq!(
            management_failure_reason(false, ErrorCode::PqSignInUnavailable),
            None,
            "another change refused as unavailable is not about keys"
        );
        assert_eq!(
            management_failure_reason(true, ErrorCode::PqSignInFactorMissing),
            None,
            "a key that was not touched is not the server's age"
        );
    }

    #[test]
    fn a_version_or_seal_refusal_reaches_the_page_by_name() {
        use citadel_io::ErrorCode;
        assert_eq!(
            failure_reason(ErrorCode::ProtocolVersionUnsupported),
            Some(FailureReason::ProtocolVersionUnsupported)
        );
        assert_eq!(
            failure_reason(ErrorCode::RevfsSealUnrecognised),
            Some(FailureReason::RevfsSealUnrecognised)
        );
    }
}
