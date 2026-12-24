//! `WakeNotices` requests: gather the facts, ask `kernel::wake_notices::rules`, write the counters,
//! and hand each device's signed notice to the host (`wake_notices_deliver`).
//!
//! - Send needs `SendWakeNotice`, a target inside the app, a `[wake]` policy, a host that
//!   delivers and a server identity to sign with; without any of those it is refused and nothing
//!   is counted.
//! - GetPrefs and SetPrefs act on the caller's own rule only.

use super::telemetry::now_ms;
use super::wake_notices_deliver::deliver;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::push_targets::{may_register_push, NO_WAKE_KEY};
use crate::kernel::secure_links::target::validate_target;
use crate::kernel::transaction::wake_notices_store::WAKE_LOCK;
use crate::kernel::wake_notices::prefs::{owner_default_w7, validate};
use crate::kernel::wake_notices::rules::{decide, SenderRecord, WakeDecision, WakeFacts};
use crate::kernel::wake_notices::sender::NOT_CONFIGURED;
use crate::WorkspaceProtocolResponse;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::wake_notices::{
    WakeKind, WakeNoticesRequest, WakeNoticesResponse, WakePrefs,
};

pub(super) type Answer = Result<WorkspaceProtocolResponse, NetworkError>;

pub(super) fn answer(response: WakeNoticesResponse) -> Answer {
    Ok(WorkspaceProtocolResponse::WakeNotices(response))
}

pub(super) fn refused(reason: &str) -> Answer {
    answer(WakeNoticesResponse::Refused {
        reason: reason.to_string(),
    })
}

pub(super) async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    requester_cid: Option<u64>,
    request: &WakeNoticesRequest,
) -> Answer {
    match request {
        WakeNoticesRequest::Send { to, kind, target } => {
            send(kernel, (actor, requester_cid), to, *kind, target).await
        }
        WakeNoticesRequest::GetPrefs => answer(WakeNoticesResponse::Prefs {
            prefs: prefs_of(kernel, actor).await?,
        }),
        WakeNoticesRequest::SetPrefs { prefs } => {
            if let Err(why) = validate(prefs) {
                return refused(&why);
            }
            let backend = &kernel.domain_operations.backend_tx_manager;
            backend.save_wake_prefs(actor, prefs).await?;
            answer(WakeNoticesResponse::PrefsSaved)
        }
    }
}

async fn prefs_of<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user: &str,
) -> Result<WakePrefs, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    Ok(backend
        .wake_prefs(user)
        .await?
        .unwrap_or_else(owner_default_w7))
}

/// `actor` is the sender, and `sender_cid` the connection it asked through (none in process).
async fn send<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    (actor, sender_cid): (&str, Option<u64>),
    to: &str,
    kind: WakeKind,
    target: &str,
) -> Answer {
    let Some(policy) = kernel.wake_policy().copied() else {
        return refused(NOT_CONFIGURED);
    };
    if kernel.wake_sender().is_none() {
        return refused(NOT_CONFIGURED);
    }
    if kernel.server_identity().is_none() {
        return refused(NO_WAKE_KEY);
    }
    if let Err(why) = validate_target(target) {
        return refused(&why);
    }
    let now = now_ms()?;
    let sender_may_send = kernel
        .domain_operations
        .holds_workspace_permission(actor, Permission::SendWakeNotice)
        .await?;
    let recipient_role = kernel
        .workspace_role_of(to)
        .await
        .map_err(NetworkError::msg)?;
    let prefs = prefs_of(kernel, to).await?;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let guard = WAKE_LOCK.lock().await;
    let record = backend
        .wake_sender_record(actor)
        .await?
        .unwrap_or_else(SenderRecord::empty);
    let facts = WakeFacts {
        sender: actor,
        sender_may_send,
        recipient: to,
        recipient_may_be_woken: may_register_push(recipient_role.as_ref()),
        prefs: &prefs,
        pair: record.pairs.get(to).copied(),
        window: record.window,
        now_ms: now,
    };
    let (pair, window, deliverable) = match decide(&facts, &policy.limits) {
        WakeDecision::Refused(reason) => return refused(reason),
        WakeDecision::RateLimited { retry_after_ms } => {
            return answer(WakeNoticesResponse::RateLimited { retry_after_ms })
        }
        WakeDecision::NotDelivered { pair, window } => (pair, window, false),
        WakeDecision::Send { pair, window } => (pair, window, true),
    };
    let record = record.after(to, pair, window, &policy.limits, now);
    backend.save_wake_sender_record(actor, &record).await?;
    drop(guard);
    if !deliverable {
        return answer(WakeNoticesResponse::NotDelivered);
    }
    deliver(kernel, (actor, sender_cid), to, kind, target, now).await
}
