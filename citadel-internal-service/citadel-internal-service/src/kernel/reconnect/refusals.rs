//! Which failed connects a retry cannot fix, from the SDK's error registry.

use super::policy::{FailureKind, SERVER_HOLDS_SESSION};
use super::rendered::{renders, states};
use citadel_io::ErrorCode;

/// The account errors a retry cannot fix. From the SDK's registry, not copied strings.
///
/// `PreconnectRefused` is the server not going on with the connect's first packet: an account
/// it does not hold (a server that restarted without its accounts) or a packet that does not
/// open under the account's keys. Asking again with the same keys gets the same answer.
///
/// The admission refusals are the server's Turnstile check: a reconnect cannot show the
/// widget, so retrying asked the same question every attempt for ten minutes. The user has
/// to sign in again (the failure says so, see `refusal`).
///
/// `PqSignInFailed` is the server's one answer to a post-quantum sign-in that did not prove
/// the account ("Authentication failed"): the password this session kept is no longer the
/// account's, or the account now asks for a factor a reconnect cannot give. It was retried
/// for the whole ten minutes, 24 attempts, each refused the same way.
const REFUSALS: [ErrorCode; 14] = [
    ErrorCode::AccountClientNonExists,
    ErrorCode::AccountServerNonExists,
    ErrorCode::AccountInvalidUsername,
    ErrorCode::AccountInvalidPassword,
    ErrorCode::AccountDisengaged,
    ErrorCode::PreconnectRefused,
    ErrorCode::PqSignInAdmissionRequired,
    ErrorCode::PqSignInAdmissionFailed,
    ErrorCode::PqSignInFailed,
    // The session's resume credential ran out, or predates a change to the account's
    // sign-in: every further attempt would be refused the same way.
    ErrorCode::ResumeCredentialExpired,
    ErrorCode::ResumeCredentialRevoked,
    // The account now asks for a password and a key together, which a device alone is not.
    ErrorCode::DeviceSignInNeedsMoreFactors,
    // One side must be updated; no number of attempts changes that.
    ErrorCode::ProtocolVersionUnsupported,
    // A browser cannot dial an account made over TCP whose server names no WebSocket URL.
    ErrorCode::NoWebEndpoint,
];

/// Whether a failed connect is worth repeating.
///
/// A refusal raised on this side keeps its code. One the SERVER sends arrives as
/// `RemoteConnectFailed` or `Generic` carrying the server's rendered error (a server
/// with no such account measured as `Generic`), so it is recognised by the text of the
/// same registry entry (see `renders`).
pub fn classify(code: ErrorCode, message: &str) -> FailureKind {
    if REFUSALS.contains(&code) {
        return FailureKind::Refused;
    }
    if states(message, SERVER_HOLDS_SESSION) {
        return FailureKind::ServerHoldsSession;
    }
    if refusal(code, message).is_some() {
        return FailureKind::Refused;
    }
    FailureKind::Transient
}

/// The registry entry a failed connect is a refusal of, by its code or, for one the server
/// sent, by the text it rendered (see `classify`).
pub fn refusal(code: ErrorCode, message: &str) -> Option<ErrorCode> {
    if REFUSALS.contains(&code) {
        return Some(code);
    }
    if !matches!(code, ErrorCode::RemoteConnectFailed | ErrorCode::Generic) {
        return None;
    }
    REFUSALS
        .iter()
        .copied()
        .find(|refusal| renders(refusal.raw_string(), message))
}
