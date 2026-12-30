//! `AppsRequest::AppPolicy`: reading, previewing and saving the workspace's rules about apps
//! (`kernel::app_policy`). Here is who may, on which revision, and once; what an edit makes is
//! `kernel::app_policy::edit`, and what is not an edit is `app_policy_read`.

use super::app_policy_draft::{draft_policy, meet_listings, not_on_these};
use super::app_policy_editor::{editing_role, editor};
use super::app_policy_known::known_apps;
use super::app_policy_read::{check_for_me, get, list_changes, preview};
use super::app_policy_save::{announce, end_disallowed_relay, save};
use super::apps::{answer, Answer, Caller};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::app_policy::AppPolicy;
use citadel_workspace_types::app_policy_answers::{AppPolicyResponse, PolicyRefusal};
use citadel_workspace_types::app_policy_protocol::{
    AppPolicyRequest, PolicyDraft, MAX_REQUEST_ID_BYTES,
};
use citadel_workspace_types::apps_responses::AppsResponse;

/// Why a request stopped: told to the caller, or a failure of the server's own.
pub(super) enum Stop {
    Refused(PolicyRefusal),
    Failed(NetworkError),
}

impl From<NetworkError> for Stop {
    fn from(e: NetworkError) -> Self {
        Self::Failed(e)
    }
}

impl From<PolicyRefusal> for Stop {
    fn from(refusal: PolicyRefusal) -> Self {
        Self::Refused(refusal)
    }
}

pub(super) type Told = Result<AppPolicyResponse, Stop>;

pub(super) async fn respond<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    request: &AppPolicyRequest,
) -> Answer {
    let told = match request {
        AppPolicyRequest::Get => get(kernel, caller).await,
        AppPolicyRequest::CheckForMe { apps } => check_for_me(kernel, caller, apps).await,
        AppPolicyRequest::Preview {
            base_revision,
            draft,
        } => preview(kernel, caller, *base_revision, draft).await,
        AppPolicyRequest::ListChanges {
            before_revision,
            limit,
        } => list_changes(kernel, caller, *before_revision, *limit).await,
        AppPolicyRequest::Set {
            base_revision,
            change,
            request_id,
        } => {
            let draft = PolicyDraft::Change(change.clone());
            commit(kernel, caller, *base_revision, &draft, request_id).await
        }
        AppPolicyRequest::Restore {
            base_revision,
            to_revision,
            request_id,
        } => {
            let draft = PolicyDraft::Restore {
                to_revision: *to_revision,
            };
            commit(kernel, caller, *base_revision, &draft, request_id).await
        }
        AppPolicyRequest::CompleteSetup { setup, request_id } => {
            let draft = PolicyDraft::Setup(setup.clone());
            commit(kernel, caller, 0, &draft, request_id).await
        }
    };
    match told {
        Ok(response) => answer(AppsResponse::AppPolicy(response)),
        Err(Stop::Refused(why)) => answer(AppsResponse::AppPolicy(AppPolicyResponse::Refused(why))),
        Err(Stop::Failed(e)) => Err(e),
    }
}

/// Whether the caller's own `request_id` already made the revision after `base_revision`.
async fn already_saved<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    policy: &AppPolicy,
    base_revision: u32,
    request_id: &str,
) -> Result<bool, NetworkError> {
    let Some(made) = base_revision
        .checked_add(1)
        .filter(|r| *r <= policy.revision)
    else {
        return Ok(false);
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let change = backend.app_policy_change(made).await?;
    Ok(change.is_some_and(|c| c.by == caller.user && c.request_id == request_id))
}

async fn commit<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    base_revision: u32,
    draft: &PolicyDraft,
    request_id: &str,
) -> Told {
    let role = editing_role(kernel, caller.user).await?;
    let named = (1..=MAX_REQUEST_ID_BYTES).contains(&request_id.len());
    if !named || !request_id.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(PolicyRefusal::Limit("request_id".to_string()).into());
    }
    let policy = {
        let _guard = APPS_LOCK.lock().await;
        let backend = &kernel.domain_operations.backend_tx_manager;
        let policy = backend.app_policy().await?;
        if let Some(refused) = not_on_these(policy.as_ref(), base_revision, draft) {
            if let Some(policy) = policy {
                if already_saved(kernel, caller, &policy, base_revision, request_id).await? {
                    return Ok(AppPolicyResponse::Saved { policy });
                }
            }
            return Ok(refused);
        }
        let (mut known, people) = known_apps(kernel).await?;
        meet_listings(kernel, caller, draft, &mut known).await?;
        let editor = editor(kernel, caller.user, &role, &people).await?;
        let draft = (draft, request_id);
        let (edited, cause) =
            draft_policy(kernel, policy.as_ref(), draft, &editor, &known, caller.now).await?;
        save(kernel, caller, &edited, cause, request_id).await?;
        edited.policy
    };
    announce(kernel, policy.revision);
    end_disallowed_relay(kernel).await?;
    Ok(AppPolicyResponse::Saved { policy })
}
