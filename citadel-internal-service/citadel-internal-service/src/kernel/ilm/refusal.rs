//! What a person reads when their message was not taken for sending. ILM refuses a send at
//! the door when a queue is at its cap; the conversation marks the message failed with this
//! reason and offers Retry. Pure.

use citadel_internal_service_connector::messenger::WrappedMessage;
use intersession_layer_messaging::{NetworkError, QueueLimitKind};

pub(crate) const PEER_BACKLOG: &str =
    "Not sent: this contact has too many undelivered messages waiting. Retry once some of them are delivered.";

pub(crate) const ACCOUNT_BACKLOG: &str =
    "Not sent: too many of your messages are waiting to be delivered. Retry once some of them are delivered.";

pub(crate) fn refusal(err: &NetworkError<WrappedMessage>) -> String {
    match err {
        NetworkError::QueueFull {
            limit: QueueLimitKind::PerPeer,
            ..
        } => PEER_BACKLOG.to_string(),
        NetworkError::QueueFull {
            limit: QueueLimitKind::Total,
            ..
        } => ACCOUNT_BACKLOG.to_string(),
        other => format!("{other:?}"),
    }
}
