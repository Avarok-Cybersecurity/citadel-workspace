//! A sign-in shows an account to the connection it was made on, where the caller gave a secret of
//! its own: never what the agent signs in with by itself (an enrolled device key, a kept session,
//! a resume credential), nor being attached already. Pure.

use super::begins::Showing;
use super::ledger::Earned;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use uuid::Uuid;

/// Whether a `Connect` offers something only the person has. One that offers any is never signed
/// in with the device's own key instead (requests/connect.rs), so its success says that the server
/// took what was offered, or that it was compared with what the server took (sign_in/proof.rs).
pub(crate) fn offers_a_secret(request: &InternalServiceRequest) -> bool {
    matches!(
        request,
        InternalServiceRequest::Connect { password, security_key, recovery_phrase, .. }
            if password.is_some() || *security_key || recovery_phrase.is_some()
    )
}

/// The account a sign-in's answer opened.
fn opened(response: &InternalServiceResponse) -> Option<u64> {
    match response {
        InternalServiceResponse::ConnectSuccess(signed_in) => Some(signed_in.cid),
        InternalServiceResponse::SessionAlreadyActive(held) => Some(held.cid),
        _ => None,
    }
}

/// `response` answers a sign-in on `connection`, for which the caller gave a secret.
pub(crate) fn note(showing: &Showing, connection: Uuid, response: &InternalServiceResponse) {
    if let Some(cid) = opened(response) {
        showing.earned(connection, cid, Earned::Secret);
    }
}

/// `response` answers a registration on `connection`, which chose the account's password.
pub(crate) fn note_registered(
    showing: &Showing,
    connection: Uuid,
    response: &InternalServiceResponse,
) {
    if let InternalServiceResponse::RegisterSuccess(registered) = response {
        showing.earned(connection, registered.cid, Earned::Secret);
    }
}

#[cfg(test)]
#[path = "sign_ins_tests.rs"]
mod tests;
