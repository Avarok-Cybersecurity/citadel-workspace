//! `AskToInstall`, `ListInstallAsks`, `AnswerInstallAsk`: a member asks for an app they may not
//! install, the members who could install it there answer (`kernel::apps::asks`).
//!
//! The ask names a signed listing, verified here as an install's is, so the app's name and what it
//! asks for are the manifest's. Each approver, and later the asker, gets the ask as a
//! server-originated entry in their Scratchpad inbox (`admin_requests::deliver_entry`): stamped by
//! the server, kept until a client of theirs has written it, so nobody's chat text can pose as one.

use super::admin_requests::deliver_entry;
use super::apps::{finish, Answer, Caller, Step};
use super::apps_ask_approvers::{approvers, may_answer, Asked};
use super::apps_gather::{holds_at, scope_node_exists};
use super::apps_offer::resolve_offer;
use crate::kernel::apps::asks::{answered, ask_limit, asked_capabilities, may_ask_for};
use crate::kernel::apps::install::is_first_party;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_social_store::SOCIAL_LOCK;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::admin_requests::AdminRequestEntry;
use citadel_workspace_types::apps::InstallScope;
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::ListingOffer;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::apps_social::{
    checked_note, with_ask, AskDecision, AskState, InstallAsk,
};
use citadel_workspace_types::structs::Permission;

fn entry_for(ask: &InstallAsk, from: &str, at_ms: u64) -> AdminRequestEntry {
    let text = match &ask.state {
        AskState::Open => format!(
            "Asks you to install {} {}. Open Apps, then Requests, to answer.",
            ask.app_name, ask.version
        ),
        AskState::Approved { .. } => format!("Approved your ask for {}.", ask.app_name),
        AskState::Declined { .. } => format!("Declined your ask for {}.", ask.app_name),
    };
    AdminRequestEntry {
        id: format!("ask.{}.{at_ms:x}", ask.id),
        from_user: from.to_string(),
        at_ms,
        text,
        notice: Some(ask.clone()),
    }
}

pub(super) async fn ask_to_install<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    listing: &ListingOffer,
    scope: &InstallScope,
    note: &str,
) -> Answer {
    finish(ask_steps(kernel, caller, listing, scope, note).await)
}

async fn ask_steps<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    listing: &ListingOffer,
    scope: &InstallScope,
    note: &str,
) -> Step<AppsResponse> {
    let note =
        checked_note(note).ok_or_else(|| AppsRefusal::Limit("the note is too long".to_string()))?;
    may_ask_for(scope, caller.user)?;
    if let InstallScope::Node(node) | InstallScope::NodeTree(node) = scope {
        let sees = scope_node_exists(kernel, node).await?
            && holds_at(kernel, caller.user, node, Permission::ViewContent).await?;
        if !sees {
            return Err(AppsRefusal::Unavailable.into());
        }
    }
    let offered = resolve_offer(kernel, caller, listing).await?;
    let manifest = &offered.manifest;
    if !manifest.scopes.contains(&scope.kind()) {
        return Err(AppsRefusal::ScopeNotSupported.into());
    }
    let asked = Asked {
        scope,
        supported: &manifest.scopes,
        requests: &manifest.capabilities,
        first_party_key: is_first_party(&manifest.publisher.mldsa65_public_key),
        asker: caller.user,
    };
    let to = approvers(kernel, &asked).await?;
    if to.is_empty() {
        return Err(AppsRefusal::NobodyCanApprove.into());
    }
    let ask = {
        let backend = &kernel.domain_operations.backend_tx_manager;
        let _guard = SOCIAL_LOCK.lock().await;
        let asks = backend.app_asks().await?;
        if let Some(refusal) = ask_limit(&asks, caller.user, &manifest.id, scope, caller.now) {
            return Err(refusal.into());
        }
        let ask = InstallAsk {
            id: uuid::Uuid::new_v4().to_string(),
            app_id: manifest.id.clone(),
            app_name: manifest.name.clone(),
            version: manifest.version.clone(),
            scope: scope.clone(),
            capabilities: asked_capabilities(&manifest.capabilities)
                .into_iter()
                .collect(),
            note,
            asked_by: caller.user.to_string(),
            asked_at_ms: caller.now,
            state: AskState::Open,
        };
        backend.save_app_asks(&with_ask(asks, ask.clone())).await?;
        ask
    };
    deliver_entry(kernel, &to, &entry_for(&ask, caller.user, caller.now)).await?;
    Ok(AppsResponse::AskSent {
        ask,
        approvers: u32::try_from(to.len()).unwrap_or(u32::MAX),
    })
}

pub(super) async fn list_asks<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
) -> Answer {
    let step = async {
        let asks = kernel
            .domain_operations
            .backend_tx_manager
            .app_asks()
            .await?;
        let mut mine = Vec::new();
        let mut to_answer = Vec::new();
        for ask in asks.into_iter().rev() {
            if ask.asked_by == caller.user {
                mine.push(ask);
            } else if may_answer(kernel, &ask, caller.user).await? {
                to_answer.push(ask);
            }
        }
        Ok(AppsResponse::InstallAsks { mine, to_answer })
    };
    finish(step.await)
}

pub(super) async fn answer_ask<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    ask_id: &str,
    decision: &AskDecision,
) -> Answer {
    let step = async {
        let backend = &kernel.domain_operations.backend_tx_manager;
        let done = {
            let _guard = SOCIAL_LOCK.lock().await;
            let mut asks = backend.app_asks().await?;
            let Some(at) = asks.iter().position(|a| a.id == ask_id) else {
                return Err(AppsRefusal::Unavailable.into());
            };
            if !may_answer(kernel, &asks[at], caller.user).await? {
                return Err(AppsRefusal::Unavailable.into());
            }
            let install = match decision {
                AskDecision::Approve { install_id } => backend.app_install(install_id).await?,
                AskDecision::Decline => None,
            };
            let done = answered(
                &asks[at],
                decision,
                caller.user,
                caller.now,
                install.as_ref(),
            )?;
            asks[at] = done.clone();
            backend.save_app_asks(&asks).await?;
            done
        };
        let asker = [done.asked_by.clone()];
        deliver_entry(kernel, &asker, &entry_for(&done, caller.user, caller.now)).await?;
        Ok(AppsResponse::AskAnswered { ask: done })
    };
    finish(step.await)
}
