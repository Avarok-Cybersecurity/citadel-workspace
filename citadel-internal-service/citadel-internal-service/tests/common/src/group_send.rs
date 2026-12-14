//! A group message sent and its own answer awaited, for tests that assert a
//! member can still speak in a group, not only that it hears it.

use crate::group::recv_until;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::MessageGroupKey;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

/// Sends `text` to the group as `cid` and returns the agent's answer to that
/// send: `GroupMessageSuccess` or `GroupMessageFailure`.
pub async fn group_message_answered(
    tx: &UnboundedSender<InternalServiceRequest>,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    group_key: MessageGroupKey,
    text: &[u8],
) -> InternalServiceResponse {
    let request_id = Uuid::new_v4();
    tx.send(InternalServiceRequest::GroupMessage {
        cid,
        message: text.to_vec(),
        group_key,
        request_id,
    })
    .expect("service channel open");
    recv_until(rx, "GroupMessage answer", |r| match r {
        InternalServiceResponse::GroupMessageSuccess(s) => s.request_id == Some(request_id),
        InternalServiceResponse::GroupMessageFailure(f) => f.request_id == Some(request_id),
        _ => false,
    })
    .await
}
