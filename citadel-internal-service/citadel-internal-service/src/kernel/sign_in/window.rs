//! What a sign-in window's session (pq-oauth's consent pop-up, `Standing::SignInWindow`) may ask
//! the agent for. It signed in once, to consent for one app: it keeps no say over the account's
//! devices or sign-in methods, cannot delete the account, and builds no peer links. It may still
//! talk to its workspace, list what it is, withdraw itself and sign out.
//!
//! The agent's rule only: the server does not yet hold a window to a narrower scope (a
//! follow-up), so a window's agent that skipped this check would be answered by the server as
//! any device of the account.

use citadel_internal_service_types::InternalServiceRequest;

pub(crate) const WINDOW_ONLY: &str = "This session is a sign-in window for one app: it can \
     consent, withdraw itself or sign out, and nothing that changes the account";

/// Whether a sign-in window's session is refused this request.
pub(crate) fn refuses(command: &InternalServiceRequest) -> bool {
    use InternalServiceRequest as R;
    matches!(
        command,
        // The account's devices: approve, hand over, revoke, certify a wake key.
        R::DeviceApproveBegin { .. }
            | R::DeviceApproveConfirm { .. }
            | R::DeviceHandoverComplete { .. }
            | R::RevokeAccountDevice { .. }
            | R::CertifyWakeKey { .. }
            // How the account signs in: keys, password, policy, phrase, credential names.
            | R::SignInManagement { .. }
            // The account itself.
            | R::Deregister { .. }
            // Peer links: a window has no certificate to sign them with.
            | R::PeerRegister { .. }
            | R::PeerRegisterRespond { .. }
            | R::PeerConnect { .. }
            | R::PeerConnectAccept { .. }
    )
}

#[cfg(test)]
#[path = "window_tests.rs"]
mod tests;
