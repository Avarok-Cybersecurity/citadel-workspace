//! A queued message the store can no longer read is set aside (connector `backend/rows.rs`),
//! and with its bytes goes which message it was. Its sender is told, so that it is never lost
//! in silence: they check their recent messages and send again. Marking the exact bubble needs
//! the queued numbers kept per message, which is later work.

use citadel_internal_service_types::MessageSendFailure;
use intersession_layer_messaging::QueueKind;

/// What account `cid`'s windows are told when its `queue` lost a row to `peer_name`. An
/// unreadable inbound row is not the sender's to act on here, so it says nothing.
pub(crate) fn undelivered_notice(
    cid: u64,
    queue: QueueKind,
    peer_name: Option<String>,
) -> Option<MessageSendFailure> {
    if queue != QueueKind::Outbound {
        return None;
    }
    let message = match peer_name {
        Some(name) => format!(
            "A message to {name} could not be delivered. Check your recent messages to them and send again if needed."
        ),
        None => "A message you sent could not be delivered. Check your recent messages and send again if needed.".to_string(),
    };
    Some(MessageSendFailure {
        cid,
        message,
        request_id: None,
    })
}
