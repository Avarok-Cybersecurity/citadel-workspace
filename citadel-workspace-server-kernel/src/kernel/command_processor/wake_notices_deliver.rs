//! A notice `rules::decide` admitted, delivered: the recipient's devices from the host, one wake
//! link for all of them, and each device's notice signed for it alone. The recipient's live agent
//! sessions are told the same wake (`wake_notices::live`), when the sender asked through a
//! connection: the agent names the sender's account to show what it holds from them.

use super::wake_notices::{answer, refused, Answer};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::wake_links::mint::mint_wake_link;
use crate::kernel::wake_notices::live::{tell, LiveWake};
use crate::kernel::wake_notices::notice::{notice_kind, sign, Notice, NoticeBody};
use crate::kernel::wake_notices::sender::{DeviceNotice, WakeHostRefused, NOT_CONFIGURED};
use citadel_logging::error;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::wake_notices::{WakeKind, WakeNoticesResponse};

/// Said to the sender when the host could not deliver; the host's words go to the log.
pub(super) const NOT_SENT_NOW: &str = "The notice could not be sent just now";

pub(super) async fn deliver<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    (sender, sender_cid): (&str, Option<u64>),
    to: &str,
    kind: WakeKind,
    target: &str,
    now: u64,
) -> Answer {
    let (Some(host), Some(identity)) = (kernel.wake_sender(), kernel.server_identity()) else {
        return refused(NOT_CONFIGURED);
    };
    let devices = match host.devices(to).await {
        Ok(devices) => devices,
        Err(WakeHostRefused(why)) => {
            error!(target: "citadel", "The host could not list {to}'s devices for a notice: {why}");
            return refused(NOT_SENT_NOW);
        }
    };
    // A send that came through no connection names no account the agent could show text from.
    let live = sender_cid
        .zip(kernel.mailbox())
        .filter(|(_, mailbox)| mailbox.is_live(to));
    if devices.is_empty() && live.is_none() {
        return answer(WakeNoticesResponse::NotDelivered);
    }
    let link = mint_wake_link(kernel, sender, to, target, now).await?;
    let sender_name = kernel
        .domain_operations
        .backend_tx_manager
        .get_user(sender)
        .await?
        .map(|user| user.name)
        .ok_or_else(|| NetworkError::msg(format!("{sender} sent a notice and has no account")))?;
    let told = live.map_or(0, |(sender_cid, mailbox)| {
        let wake = LiveWake {
            sender_cid,
            sender_name: &sender_name,
            kind,
            token: &link.token,
            expires_at_ms: link.expires_ms,
        };
        tell(mailbox, to, &wake)
    });
    if devices.is_empty() {
        return answer(match told {
            0 => WakeNoticesResponse::NotDelivered,
            _ => WakeNoticesResponse::Sent,
        });
    }
    let mut notices = Vec::with_capacity(devices.len());
    for device_id in devices {
        let notice = Notice {
            issued_at_ms: now,
            expires_at_ms: link.expires_ms,
            server: identity.plan().canonical.as_str().to_string(),
            account: to.to_string(),
            device_id: device_id.clone(),
            body: NoticeBody::Wake {
                kind: notice_kind(kind),
                sender: sender.to_string(),
                sender_name: sender_name.clone(),
                token: link.token.clone(),
                text_digest: None,
            },
        };
        let bytes = sign(&notice, identity.wake_key()).map_err(NetworkError::msg)?;
        notices.push(DeviceNotice {
            device_id,
            notice: bytes,
        });
    }
    match host.send(to, kind, notices).await {
        Ok(()) => answer(WakeNoticesResponse::Sent),
        Err(WakeHostRefused(why)) => {
            error!(target: "citadel", "The host could not deliver a notice to {to}: {why}");
            match told {
                0 => refused(NOT_SENT_NOW),
                _ => answer(WakeNoticesResponse::Sent),
            }
        }
    }
}
