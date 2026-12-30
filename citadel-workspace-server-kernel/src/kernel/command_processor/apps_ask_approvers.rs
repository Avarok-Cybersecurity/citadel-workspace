//! Who could answer an ask (`kernel::apps::asks::may_approve`), read from the role table and node
//! grants now: when the ask is made, to choose whose inbox it lands in, and again whenever someone
//! lists or answers it, so a member who lost the permission since cannot answer.

use super::app_policy_editor::may_edit_for;
use super::apps_gather::{members, snapshot};
use crate::kernel::apps::asks::{may_approve, may_approve_ruled, ApproverInput};
use crate::kernel::apps::facts::authority_node;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::apps::{InstallScope, ScopeKind};
use citadel_workspace_types::apps_manifest::CapabilityRequest;
use citadel_workspace_types::apps_social::InstallAsk;

/// What deciding who could answer an ask reads about the app.
pub(super) struct Asked<'a> {
    pub scope: &'a InstallScope,
    pub supported: &'a [ScopeKind],
    pub requests: &'a [CapabilityRequest],
    pub first_party_key: bool,
    pub asker: &'a str,
}

/// Whether `member` could install the app at the scope as asked, read now.
async fn could_install<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    asked: &Asked<'_>,
    member: &str,
) -> Result<bool, NetworkError> {
    let authority = authority_node(asked.scope, WORKSPACE_ROOT_ID);
    let at_root = snapshot(kernel, member, WORKSPACE_ROOT_ID).await?;
    let at_authority = snapshot(kernel, member, authority).await?;
    let input = ApproverInput {
        member,
        scope: asked.scope,
        supported: asked.supported,
        requests: asked.requests,
        first_party_key: asked.first_party_key,
        at_root: &at_root,
        at_authority: &at_authority,
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    if backend.app_policy().await?.is_none() {
        return Ok(may_approve(&input));
    }
    let edits = may_edit_for(kernel, member, asked.asker).await?;
    Ok(may_approve_ruled(&input, edits))
}

/// The members, the asker aside, who could install the app at the scope as asked.
pub(super) async fn approvers<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    asked: &Asked<'_>,
) -> Result<Vec<String>, NetworkError> {
    let mut found = Vec::new();
    for member in members(kernel)
        .await?
        .into_iter()
        .filter(|m| m != asked.asker)
    {
        if could_install(kernel, asked, &member).await? {
            found.push(member);
        }
    }
    Ok(found)
}

/// What an ask asked, as `approvers` reads it again when it is answered. Every capability is asked
/// for, none optional. A first-party-only capability is in an ask only if someone could grant it
/// when it was made, which takes the first-party key, so it is read as signed by one.
fn requests_of(ask: &InstallAsk) -> Vec<CapabilityRequest> {
    ask.capabilities
        .iter()
        .map(|cap| CapabilityRequest {
            cap: *cap,
            why: String::new(),
            optional: false,
            hosts: None,
            routes: None,
            targets: None,
            topics: None,
            servers: None,
        })
        .collect()
}

pub(super) async fn may_answer<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    ask: &InstallAsk,
    member: &str,
) -> Result<bool, NetworkError> {
    if ask.asked_by == member {
        return Ok(false);
    }
    let requests = requests_of(ask);
    let supported = [ask.scope.kind()];
    let asked = Asked {
        scope: &ask.scope,
        supported: &supported,
        requests: &requests,
        first_party_key: true,
        asker: &ask.asked_by,
    };
    could_install(kernel, &asked, member).await
}
