//! What an app session's account was answered when it signed in to its server.

use super::transport::unavailable;
use crate::kernel::apps::session::rules::Refusal;
use citadel_internal_service_types::{FailureReason, InternalServiceResponse};
use citadel_io::ErrorCode;
use citadel_sdk::prelude::{older_node, NetworkError, OlderNode};

/// The account's CID from what its sign-in answered.
pub(super) fn signed_in(answer: InternalServiceResponse) -> Result<u64, Refusal> {
    match answer {
        InternalServiceResponse::ConnectSuccess(ok) => Ok(ok.cid),
        InternalServiceResponse::SessionAlreadyActive(live) => Ok(live.cid),
        InternalServiceResponse::ConnectFailure(f) => {
            Err(refused("connect", f.reason_code, f.message))
        }
        InternalServiceResponse::RegisterFailure(f) => {
            Err(refused("register", f.reason_code, f.message))
        }
        other => Err(unavailable("signing in", format!("{other:?}"))),
    }
}

fn refused(what: &str, reason: Option<FailureReason>, message: String) -> Refusal {
    match reason {
        Some(FailureReason::IdentityLocked) => Refusal::IdentityLocked,
        Some(FailureReason::ProtocolVersionUnsupported) => {
            let code = ErrorCode::ProtocolVersionUnsupported.as_u16();
            match older_node(&NetworkError::from_wire(code, message.clone())) {
                Some(OlderNode::Other) => Refusal::ServerOutdated,
                Some(OlderNode::This) => Refusal::AgentOutdated,
                None => unavailable(what, message),
            }
        }
        _ => unavailable(what, message),
    }
}

#[cfg(test)]
mod tests {
    //! Control: drop the `ProtocolVersionUnsupported` arm → both directions read `unavailable`.
    use super::*;
    use crate::kernel::sign_in::failure_reason;
    use citadel_internal_service_types::{ConnectFailure, RegisterFailure};
    use citadel_io::error;
    use citadel_sdk::prelude::{OLDEST_PEER_PROTOCOL_VERSION, PROTOCOL_VERSION_PARTS};

    /// A refusal of protocol `refused` by a node that admits nothing before `oldest`.
    fn version_refusal(refused: &str, oldest: &str) -> NetworkError {
        error!(
            ErrorCode::ProtocolVersionUnsupported,
            refused.to_string(),
            oldest.to_string()
        )
    }

    /// `err` as the agent answers a failed first sign-in and a later one.
    fn answers(err: NetworkError) -> [InternalServiceResponse; 2] {
        let reason_code = failure_reason(err.code());
        let registering = RegisterFailure {
            cid: 0,
            message: err.to_string(),
            request_id: None,
            reason_code,
            admission_challenge: None,
            held_for_server: None,
        };
        let connecting = ConnectFailure {
            cid: 0,
            message: err.into_string(),
            request_id: None,
            reason_code,
            admission_challenge: None,
        };
        [
            InternalServiceResponse::RegisterFailure(registering),
            InternalServiceResponse::ConnectFailure(connecting),
        ]
    }

    #[test]
    fn a_server_older_than_this_agent_admits_is_what_needs_the_update() {
        let (major, minor, patch) = OLDEST_PEER_PROTOCOL_VERSION;
        let oldest = format!("{major}.{minor}.{patch}");
        for answer in answers(version_refusal("0.12.4", &oldest)) {
            let refusal = signed_in(answer).unwrap_err();
            assert_eq!(refusal, Refusal::ServerOutdated);
            assert_eq!(refusal.wire(), "server_outdated");
        }
    }

    #[test]
    fn an_agent_older_than_the_server_admits_is_what_needs_the_update() {
        let (major, minor, patch) = PROTOCOL_VERSION_PARTS;
        let own = format!("{major}.{minor}.{patch}");
        let oldest = format!("{major}.{minor}.{}", patch + 1);
        for answer in answers(version_refusal(&own, &oldest)) {
            let refusal = signed_in(answer).unwrap_err();
            assert_eq!(refusal, Refusal::AgentOutdated);
            assert_eq!(refusal.wire(), "agent_outdated");
        }
    }

    #[test]
    fn any_other_failure_stays_unavailable() {
        for answer in answers(error!(ErrorCode::Generic, "connection refused")) {
            let refusal = signed_in(answer).unwrap_err();
            assert!(matches!(refusal, Refusal::Unavailable(_)), "{refusal:?}");
        }
    }
}
