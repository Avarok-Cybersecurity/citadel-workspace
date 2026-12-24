//! What wakes a device when something waits in its mailbox: notice v2's `MailboxCatchUp`, carrying
//! the cursor to fetch up to, signed with the server's wake key for that device alone and expiring
//! with what waits (wake-notifications-decisions.md, "The mailbox on v2"). There is no unsigned
//! catch-up: a deposit whose notice cannot be signed wakes nobody, and the log says why.

use super::{device_hex, CatchUp, MailboxHost};
use crate::kernel::server_identity::ServerIdentity;
use crate::kernel::wake_notices::notice::{sign, Notice, NoticeBody};
use citadel_multipath::server::Conversation;
use citadel_multipath::{Cursor, DeviceId, Instant};

/// The deposit `up_to` for `to`, with its signed notice, issued at `now`.
pub(super) async fn catch_up(
    host: &dyn MailboxHost,
    identity: &ServerIdentity,
    to: DeviceId,
    up_to: Cursor,
    expires_at: Instant,
    conversation: Conversation,
    now: Instant,
) -> Result<CatchUp, String> {
    let user_id = host
        .user_of(to)
        .await
        .map_err(|e| format!("{e:?}"))?
        .ok_or_else(|| format!("{to:?} has no account on record"))?;
    let notice = Notice {
        issued_at_ms: now.0,
        expires_at_ms: expires_at.0,
        server: identity.plan().canonical.as_str().to_string(),
        account: user_id.clone(),
        device_id: device_hex(to),
        body: NoticeBody::MailboxCatchUp { up_to: up_to.0 },
    };
    Ok(CatchUp {
        to,
        user_id,
        up_to,
        expires_at,
        conversation,
        notice: sign(&notice, identity.wake_key())?,
    })
}
