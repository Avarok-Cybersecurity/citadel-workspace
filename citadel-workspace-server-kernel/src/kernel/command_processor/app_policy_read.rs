//! What is read of the rules about apps: all of them, for an editor; one's own answer about an
//! app, for anyone; what a draft would do, for whoever could save it; and the history.

use super::app_policy::Told;
use super::app_policy_draft::{draft_policy, meet_listings, not_on_these};
use super::app_policy_editor::{editing_role, editor};
use super::app_policy_facts::{needs_in, person};
use super::app_policy_known::known_apps;
use super::apps::{Caller, Halt, Step};
use super::apps_member::visible_install;
use super::apps_offer::resolve_offer;
use crate::kernel::app_policy::effects::effects;
use crate::kernel::app_policy::reach::for_me;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::app_needs::{needs_of, AppNeeds};
use citadel_workspace_types::app_policy_answers::{AppForMe, AppPolicyResponse, PolicyRefusal};
use citadel_workspace_types::app_policy_protocol::{
    AppRef, PolicyDraft, MAX_CHECKED_APPS, MAX_LISTED_CHANGES,
};

pub(super) async fn get<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
) -> Told {
    editing_role(kernel, caller.user).await?;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let policy = backend.app_policy().await?;
    let (known, _) = known_apps(kernel).await?;
    Ok(AppPolicyResponse::Policy {
        policy,
        apps: known.listed(),
    })
}

/// What the app asks for, if the caller may see it.
async fn needs_of_ref<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    app: &AppRef,
) -> Step<Option<AppNeeds>> {
    match app {
        AppRef::Install(id) => {
            let (install, _) = visible_install(kernel, caller, id).await?;
            let backend = &kernel.domain_operations.backend_tx_manager;
            let release = backend.app_release(&install.manifest_sha256).await?;
            let needs = release.and_then(|r| needs_in(&r.manifest));
            Ok(needs.map(|(_, needs)| needs))
        }
        AppRef::Listing(listing) => {
            let offered = resolve_offer(kernel, caller, listing).await?;
            Ok(needs_of(&offered.manifest).ok())
        }
    }
}

pub(super) async fn check_for_me<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    apps: &[AppRef],
) -> Told {
    if apps.len() > MAX_CHECKED_APPS {
        return Err(PolicyRefusal::Limit("apps".to_string()).into());
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    let Some(policy) = backend.app_policy().await? else {
        return Ok(AppPolicyResponse::ForMe {
            revision: 0,
            answers: Vec::new(),
        });
    };
    let me = person(kernel, caller.user).await?;
    let mut answers = Vec::new();
    for app in apps {
        let needs = match needs_of_ref(kernel, caller, app).await {
            Ok(needs) => needs,
            Err(Halt::Refused(_)) => None,
            Err(Halt::Failed(e)) => return Err(e.into()),
        };
        let answer = needs.map_or(AppForMe::Unavailable, |needs| for_me(&policy, &me, &needs));
        answers.push(answer);
    }
    Ok(AppPolicyResponse::ForMe {
        revision: policy.revision,
        answers,
    })
}

pub(super) async fn preview<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    base_revision: u32,
    draft: &PolicyDraft,
) -> Told {
    let role = editing_role(kernel, caller.user).await?;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let policy = backend.app_policy().await?;
    if let Some(refused) = not_on_these(policy.as_ref(), base_revision, draft) {
        return Ok(refused);
    }
    let (mut known, people) = known_apps(kernel).await?;
    meet_listings(kernel, caller, draft, &mut known).await?;
    let editor = editor(kernel, caller.user, &role, &people).await?;
    let (now, unsaved) = (caller.now, (draft, ""));
    let (edited, _) = draft_policy(kernel, policy.as_ref(), unsaved, &editor, &known, now).await?;
    let after = edited.policy;
    let effects = effects(policy.as_ref(), &after, &known.seen(), &people, caller.user);
    Ok(AppPolicyResponse::Preview {
        policy: after,
        effects,
    })
}

pub(super) async fn list_changes<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    before_revision: Option<u32>,
    limit: u32,
) -> Told {
    editing_role(kernel, caller.user).await?;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let newest = backend.app_policy().await?.map_or(0, |p| p.revision);
    let from = before_revision.map_or(newest, |before| before.saturating_sub(1).min(newest));
    let mut changes = Vec::new();
    for revision in (1..=from)
        .rev()
        .take(limit.min(MAX_LISTED_CHANGES) as usize)
    {
        let Some(change) = backend.app_policy_change(revision).await? else {
            break;
        };
        changes.push(change);
    }
    Ok(AppPolicyResponse::Changes { changes })
}
