//! `MarkGroupRead`: a member says how far they have read a node channel.
//!
//! The node chat's read receipts never worked: `read_by` existed only in the UI, nothing on the
//! wire carried it, and the footer always showed one grey "Sent". The server now keeps one cursor
//! per (channel, member), returns them with the history, and broadcasts each move, so ticks are
//! derived from what members actually reported.
//!
//! `WithdrawGroupRead` takes a member's cursor away when they stop sending read receipts: a
//! cursor left behind would keep saying how far they had read, and others would keep seeing it.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::group_access::{authorize_group, GROUP_ACCESS_DENIED};
use crate::kernel::group_chat_gates::READ_CURSOR_INTERVAL;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::group_chat::GroupReadCursor;
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::WorkspaceProtocolResponse;

/// Said to a client that writes cursors faster than the server keeps them.
pub const READ_CURSOR_TOO_SOON: &str =
    "Read receipts are kept at most once a second; this one was not recorded";

/// Why `actor_user_id` may not report reading `group_id`, or None when they may.
async fn refuse_reader<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor_user_id: &str,
    group_id: &str,
) -> Option<WorkspaceProtocolResponse> {
    authorize_group(kernel, actor_user_id, group_id, Permission::ReadMessages)
        .await
        .is_none()
        .then(|| WorkspaceProtocolResponse::Error(GROUP_ACCESS_DENIED.to_string()))
}

/// A refusal when this member's cursor in this channel changed less than a second ago.
fn refuse_too_soon<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor_user_id: &str,
    group_id: &str,
) -> Option<WorkspaceProtocolResponse> {
    let key = format!("{group_id}\u{0}{actor_user_id}");
    let now = crate::platform::Instant::now();
    (!kernel
        .group_chat_gates
        .read_cursors
        .try_pass(key, now, READ_CURSOR_INTERVAL))
    .then(|| WorkspaceProtocolResponse::Error(READ_CURSOR_TOO_SOON.to_string()))
}

pub async fn mark_read<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor_user_id: &str,
    requester_cid: Option<u64>,
    group_id: &str,
    upto_message_id: &str,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    if let Some(refused) = refuse_reader(kernel, actor_user_id, group_id).await {
        return Ok(refused);
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    // A cursor names a message of this channel, or it would claim a read of nothing.
    match backend.get_group_message(group_id, upto_message_id).await {
        Ok(Some(_)) => {}
        Ok(None) => {
            return Ok(WorkspaceProtocolResponse::Error(
                "Message not found".to_string(),
            ))
        }
        Err(e) => {
            return Ok(WorkspaceProtocolResponse::Error(format!(
                "Failed to get message: {e}"
            )))
        }
    }
    if let Some(refused) = refuse_too_soon(kernel, actor_user_id, group_id) {
        return Ok(refused);
    }
    if let Err(e) = backend
        .set_group_read_cursor(group_id, actor_user_id, upto_message_id)
        .await
    {
        return Ok(WorkspaceProtocolResponse::Error(format!(
            "Failed to record the read receipt: {e}"
        )));
    }
    let notification = WorkspaceProtocolResponse::GroupReadCursorMoved {
        group_id: group_id.to_string(),
        cursor: GroupReadCursor {
            member: actor_user_id.to_string(),
            upto_message_id: upto_message_id.to_string(),
        },
    };
    kernel.broadcast_to_group(notification.clone(), requester_cid, group_id.to_string());
    Ok(notification)
}

/// Takes the requester's cursor in `group_id` away, and tells the channel when there was one.
/// Paced by the same gate as `mark_read`, so a client cannot flood the channel by toggling.
pub async fn withdraw_read<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor_user_id: &str,
    requester_cid: Option<u64>,
    group_id: &str,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    if let Some(refused) = refuse_reader(kernel, actor_user_id, group_id).await {
        return Ok(refused);
    }
    if let Some(refused) = refuse_too_soon(kernel, actor_user_id, group_id) {
        return Ok(refused);
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    let removed = match backend
        .remove_group_read_cursor(group_id, actor_user_id)
        .await
    {
        Ok(removed) => removed,
        Err(e) => {
            return Ok(WorkspaceProtocolResponse::Error(format!(
                "Failed to withdraw the read receipt: {e}"
            )))
        }
    };
    let notification = WorkspaceProtocolResponse::GroupReadCursorWithdrawn {
        group_id: group_id.to_string(),
        member: actor_user_id.to_string(),
    };
    if removed {
        kernel.broadcast_to_group(notification.clone(), requester_cid, group_id.to_string());
    }
    Ok(notification)
}
