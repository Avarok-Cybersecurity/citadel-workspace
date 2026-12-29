//! A person's own rules last as long as the rules can be about them. They go when the account
//! goes, so that whoever registers the name next starts with none; and when the person becomes an
//! Owner, whose rules nobody may edit (`authority`). They go from the earlier rules kept to be
//! put back as well, so that putting those back does not bring them back.
//!
//! A member who is removed or banned keeps their account, and so their name and their rules.

use super::app_policy_save::{announce, end_disallowed_relay, save};
use super::apps::Caller;
use super::telemetry::now_ms;
use crate::kernel::app_policy::edit::without;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use crate::{WorkspaceProtocolRequest, WORKSPACE_ROOT_ID};
use citadel_logging::error;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_types::user::username_to_cid;
use citadel_workspace_types::app_policy::AppPolicy;
use citadel_workspace_types::app_policy_answers::ChangeCause;
use citadel_workspace_types::roles::OWNER_ROLE_ID;
use std::collections::BTreeSet;

/// Whether `command` can make someone an Owner.
pub(super) fn may_make_an_owner(command: &WorkspaceProtocolRequest) -> bool {
    matches!(
        command,
        WorkspaceProtocolRequest::CreateWorkspace { .. }
            | WorkspaceProtocolRequest::UpdateWorkspace { .. }
            | WorkspaceProtocolRequest::AddMember { .. }
            | WorkspaceProtocolRequest::UpdateMemberRole { .. }
            | WorkspaceProtocolRequest::Roles(_)
    )
}

/// Why `username`'s rules go, if they do. `gone` is the account deregistered just now: its name
/// may have been registered again since.
async fn why_gone<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    gone: Option<u64>,
) -> Result<Option<ChangeCause>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let deregistered = gone == Some(username_to_cid(username));
    if deregistered || !backend.account_is_registered(username).await? {
        return Ok(Some(ChangeCause::AccountGone));
    }
    let user = backend.get_user(username).await?;
    let owner = user.is_some_and(|user| user.role_id_in(WORKSPACE_ROOT_ID) == Some(OWNER_ROLE_ID));
    Ok(owner.then_some(ChangeCause::BecameOwner))
}

/// Drop the rules of everyone they can no longer be about. `by` is who did what led to it, empty
/// when nobody of this workspace did.
pub(crate) async fn drop_rules_without_a_person<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    by: &str,
    gone: Option<u64>,
) -> Result<(), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = APPS_LOCK.lock().await;
    let Some(mut policy) = backend.app_policy().await? else {
        return Ok(());
    };
    let earlier = backend.app_policies_kept(policy.revision).await?;
    let named = |policy: &AppPolicy| policy.members.keys().cloned().collect::<Vec<_>>();
    let mut people: BTreeSet<String> = named(&policy).into_iter().collect();
    people.extend(earlier.iter().flat_map(named));
    let (mut accounts, mut owners) = (BTreeSet::new(), BTreeSet::new());
    for person in people {
        match why_gone(kernel, &person, gone).await? {
            None => {}
            Some(ChangeCause::BecameOwner) => _ = owners.insert(person),
            Some(_) => _ = accounts.insert(person),
        }
    }
    let all: BTreeSet<String> = accounts.union(&owners).cloned().collect();
    for mut kept in earlier {
        let before = kept.members.len();
        kept.members.retain(|username, _| !all.contains(username));
        if kept.members.len() != before {
            backend.save_kept_app_policy(&kept).await?;
        }
    }
    let caller = Caller {
        user: by,
        now: now_ms()?,
        cid: None,
    };
    let revision = policy.revision;
    for (people, cause) in [
        (accounts, ChangeCause::AccountGone),
        (owners, ChangeCause::BecameOwner),
    ] {
        if let Some(edited) = without(&policy, &people) {
            save(kernel, &caller, &edited, cause, "").await?;
            policy = edited.policy;
        }
    }
    if policy.revision != revision {
        announce(kernel, policy.revision);
        end_disallowed_relay(kernel).await?;
    }
    Ok(())
}

/// `drop_rules_without_a_person` after something that is done whether or not this succeeds. What
/// is left over goes the next time it runs, at the latest when the server starts.
pub(crate) async fn drop_rules_after<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    by: &str,
    gone: Option<u64>,
) {
    if let Err(e) = drop_rules_without_a_person(kernel, by, gone).await {
        error!(target: "citadel", "[APPS] Rules about people who are gone were not dropped: {e:?}");
    }
}
