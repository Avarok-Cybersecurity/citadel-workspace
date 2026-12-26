//! What a [`NodeResult`] says of itself: as an error, and the callback it answers.

use super::refusal::refused;
use super::*;

impl<R: Ratchet> NodeResult<R> {
    /// Used to map error result types into hard errors
    pub fn into_result(self) -> Result<NodeResult<R>, NetworkError> {
        match self {
            NodeResult::ConnectFail(ConnectFail {
                ticket: _,
                cid_opt: _,
                error_message: err,
                admission_challenge,
                error_code,
            }) => Err(
                // As a registration's: the code the refusing side sent, unless it names nothing
                // more than the text does.
                match error_code
                    .map(|code| NetworkError::from_wire(code, err.clone()))
                    .filter(|wired| wired.code() != citadel_io::ErrorCode::Generic)
                {
                    Some(wired) if admission_challenge.is_none() => wired,
                    _ => refused(err, admission_challenge),
                },
            ),
            NodeResult::RegisterFailure(RegisterFailure {
                ticket: _,
                error_message: err,
                admission_challenge,
                error_code,
            }) => Err(
                // The code the failing side sent, unless it names nothing more than the text
                // does; then the text is read as `refused` reads it.
                match error_code
                    .map(|code| NetworkError::from_wire(code, err.clone()))
                    .filter(|wired| wired.code() != citadel_io::ErrorCode::Generic)
                {
                    Some(wired) if admission_challenge.is_none() => wired,
                    _ => refused(err, admission_challenge),
                },
            ),
            NodeResult::OutboundRequestRejected(reason) => Err(NetworkError::generic(format!(
                "Outbound request rejected: {:?}",
                String::from_utf8(reason.message_opt.unwrap_or_default())
                    .unwrap_or_else(|_| "Bad request".into())
            ))),
            NodeResult::InternalServerError(InternalServerError {
                ticket_opt: _,
                cid_opt: _,
                message: err,
            }) if crate::proto::link::is_login_deadline(&err) => {
                Err(crate::proto::link::login_deadline_error())
            }
            NodeResult::InternalServerError(InternalServerError {
                ticket_opt: _,
                cid_opt: _,
                message: err,
            }) => Err(NetworkError::generic(err)),
            NodeResult::PeerEvent(PeerEvent {
                event:
                    PeerSignal::SignalError {
                        ticket: _,
                        error: err,
                        peer_connection_type: _,
                    },
                ..
            }) => Err(NetworkError::generic(err)),
            res => Ok(res),
        }
    }

    pub fn is_connect_success_type(&self) -> bool {
        matches!(self, NodeResult::ConnectSuccess(ConnectSuccess { .. }))
    }

    pub fn callback_key(&self) -> Option<CallbackKey> {
        match self {
            NodeResult::RegisterOkay(RegisterOkay { ticket: t, cid, .. }) => {
                Some(CallbackKey::new(*t, *cid))
            }
            NodeResult::RegisterFailure(RegisterFailure { ticket: t, .. }) => {
                Some(CallbackKey::ticket_only(*t))
            }
            NodeResult::RecoverOkay(RecoverOkay { ticket: t, cid })
            | NodeResult::EnrolOkay(EnrolOkay { ticket: t, cid, .. }) => {
                Some(CallbackKey::new(*t, *cid))
            }
            NodeResult::DeRegistration(DeRegistration {
                session_cid,
                ticket_opt: t,
                ..
            }) => Some(CallbackKey::new((*t)?, *session_cid)),
            NodeResult::ConnectSuccess(ConnectSuccess {
                ticket: t,
                session_cid,
                ..
            }) => Some(CallbackKey::new(*t, *session_cid)),
            NodeResult::ConnectFail(ConnectFail {
                ticket: t, cid_opt, ..
            }) => Some(CallbackKey {
                ticket: *t,
                session_cid: *cid_opt,
            }),
            NodeResult::OutboundRequestRejected(OutboundRequestRejected {
                ticket: t,
                message_opt: _,
            }) => Some(CallbackKey::ticket_only(*t)),
            NodeResult::ObjectTransferHandle(ObjectTransferHandle {
                session_cid,
                ticket,
                ..
            }) => Some(CallbackKey::new(*ticket, *session_cid)),
            NodeResult::MailboxDelivery(MailboxDelivery {
                session_cid,
                ticket_opt: t,
                items: _,
            }) => Some(CallbackKey::new((*t)?, *session_cid)),
            NodeResult::PeerEvent(PeerEvent {
                event: _,
                ticket: t,
                session_cid,
            }) => Some(CallbackKey::new(*t, *session_cid)),
            NodeResult::GroupEvent(GroupEvent {
                session_cid,
                ticket: t,
                event: _,
            }) => Some(CallbackKey::new(*t, *session_cid)),
            NodeResult::PeerChannelCreated(PeerChannelCreated {
                ticket: t, channel, ..
            }) => Some(CallbackKey::new(*t, channel.get_session_cid())),
            NodeResult::GroupChannelCreated(GroupChannelCreated {
                ticket: t,
                channel: _,
                session_cid,
            }) => Some(CallbackKey::new(*t, *session_cid)),
            NodeResult::Disconnect(Disconnect {
                ticket: t, cid_opt, ..
            }) => Some(CallbackKey {
                ticket: *t,
                session_cid: *cid_opt,
            }),
            NodeResult::InternalServerError(InternalServerError {
                ticket_opt: t,
                cid_opt,
                message: _,
            }) => Some(CallbackKey {
                ticket: (*t)?,
                session_cid: *cid_opt,
            }),
            NodeResult::SessionList(SessionList {
                ticket: t,
                sessions: _,
            }) => Some(CallbackKey::ticket_only(*t)),
            NodeResult::ServerProbe(crate::proto::server_probe::ServerProbeResult {
                ticket,
                session_cid,
                ..
            }) => Some(CallbackKey::new(*ticket, *session_cid)),
            NodeResult::Repath(crate::proto::session_repath::RepathResult {
                ticket,
                session_cid,
                ..
            }) => Some(CallbackKey::new(*ticket, *session_cid)),
            NodeResult::Migrate(crate::proto::session_migrate::MigrateResult {
                ticket,
                session_cid,
                ..
            }) => Some(CallbackKey::new(*ticket, *session_cid)),
            NodeResult::Shutdown
            | NodeResult::PeerPathOutcome(_)
            | NodeResult::LinkHeal(_)
            | NodeResult::DevicesRevoked(_)
            | NodeResult::ResumeTheftSuspected(_)
            | NodeResult::Volunteer(_) => None,
            NodeResult::ReKeyResult(ReKeyResult {
                ticket,
                session_cid,
                ..
            }) => Some(CallbackKey::new(*ticket, *session_cid)),
            NodeResult::ReVFS(ReVFSResult {
                ticket,
                session_cid,
                ..
            }) => Some(CallbackKey::new(*ticket, *session_cid)),
        }
    }
}
