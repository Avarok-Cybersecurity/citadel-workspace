//! What a person reads when their message was not taken for sending. ILM refuses a send at
//! the door when a queue is at its cap; the conversation marks the message failed with this
//! reason and offers Retry. Pure.
//!
//! The per-peer cap is per DEVICE: a send goes to every device of the contact's account and to
//! this account's other devices, and is refused whole when any one device's queue is full. So the
//! words name whose device the messages wait for and what clears it; "this contact has too many
//! undelivered messages" read as the contact's fault while their phone showed every message.

use citadel_internal_service_connector::messenger::WrappedMessage;
use intersession_layer_messaging::{MessageMetadata, NetworkError, QueueLimitKind};

pub(crate) const ACCOUNT_BACKLOG: &str =
    "Not sent: too many of your messages are waiting to be delivered. Retry once some of them are delivered.";

fn device_backlog(queued: usize, own_device: bool) -> String {
    if own_device {
        format!(
            "Not sent: {queued} messages are waiting for one of your own devices to receive its copy, \
             and no more can wait until it does. Open Citadel on that device, or remove it from \
             your devices, then retry."
        )
    } else {
        format!(
            "Not sent: {queued} messages are waiting for one of this contact's devices to receive \
             them, and no more can wait until it does. Retry once it comes online, or ask them to \
             remove that device if they no longer use it."
        )
    }
}

pub(crate) fn refusal(err: &NetworkError<WrappedMessage>) -> String {
    match err {
        NetworkError::QueueFull {
            limit: QueueLimitKind::PerPeer,
            queued,
            message,
        } => device_backlog(
            *queued,
            message.destination_id().cid == message.source_id().cid,
        ),
        NetworkError::QueueFull {
            limit: QueueLimitKind::Total,
            ..
        } => ACCOUNT_BACKLOG.to_string(),
        other => format!("{other:?}"),
    }
}

#[cfg(test)]
#[path = "refusal_tests.rs"]
mod tests;
