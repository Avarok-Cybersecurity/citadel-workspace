//! What a draft makes of the rules, for a preview and for the save alike.

use super::app_policy::Stop;
use super::app_policy_known::KnownApps;
use super::apps::{Caller, Halt};
use super::apps_offer::resolve_offer;
use crate::kernel::app_policy::authority::Editor;
use crate::kernel::app_policy::edit::{apply, restore, Edited};
use crate::kernel::app_policy::resolve::Maker;
use crate::kernel::app_policy::setup::{set_up, SetupFacts};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::app_needs::needs_of;
use citadel_workspace_types::app_policy::{AppPolicy, PolicySubject};
use citadel_workspace_types::app_policy_answers::{AppPolicyResponse, ChangeCause, PolicyRefusal};
use citadel_workspace_types::app_policy_protocol::{DraftSelector, EntryDraft, PolicyDraft};

fn additions(draft: &PolicyDraft) -> &[EntryDraft] {
    match draft {
        PolicyDraft::Setup(setup) => &setup.add,
        PolicyDraft::Change(change) => &change.add,
        PolicyDraft::Restore { .. } => &[],
    }
}

/// The apps `draft` brings the listing of, so a rule can be made about one not installed yet.
pub(super) async fn meet_listings<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    draft: &PolicyDraft,
    known: &mut KnownApps,
) -> Result<(), Stop> {
    for entry in additions(draft) {
        let DraftSelector::App {
            app_id,
            listing: Some(listing),
            ..
        } = &entry.selector
        else {
            continue;
        };
        let unknown = || PolicyRefusal::UnknownApp(app_id.clone());
        let offered = match resolve_offer(kernel, caller, listing).await {
            Ok(offered) if offered.manifest.id == *app_id => offered.manifest,
            Ok(_) | Err(Halt::Refused(_)) => return Err(unknown().into()),
            Err(Halt::Failed(e)) => return Err(e.into()),
        };
        known.meet(&offered.name, needs_of(&offered).map_err(|_| unknown())?);
    }
    Ok(())
}

/// The rules `draft` makes of `policy`, saving nothing.
pub(super) async fn draft_policy<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    policy: Option<&AppPolicy>,
    (draft, request_id): (&PolicyDraft, &str),
    editor: &Editor<'_>,
    known: &KnownApps,
    now: u64,
) -> Result<(Edited, ChangeCause), Stop> {
    let maker = Maker {
        by: editor.username,
        at_ms: now,
        revision: policy.map_or(0, |p| p.revision) + 1,
    };
    let apps = known.needs();
    match (draft, policy) {
        (PolicyDraft::Setup(setup), None) => {
            let (first_party, in_use) = (known.first_party(), known.in_use());
            let facts = SetupFacts {
                first_party: &first_party,
                in_use: &in_use,
                apps: &apps,
            };
            let edited = set_up(setup, request_id, &facts, &maker)?;
            Ok((edited, ChangeCause::Setup))
        }
        (PolicyDraft::Change(change), Some(policy)) => {
            if let PolicySubject::Member(username) = &change.subject {
                let backend = &kernel.domain_operations.backend_tx_manager;
                if !backend.account_is_registered(username).await? {
                    return Err(PolicyRefusal::NoSuchSubject(change.subject.clone()).into());
                }
            }
            let edited = apply(policy, change, editor, &apps, &maker)?;
            Ok((edited, ChangeCause::Edit))
        }
        (PolicyDraft::Restore { to_revision }, Some(policy)) => {
            let to_revision = *to_revision;
            let backend = &kernel.domain_operations.backend_tx_manager;
            let gone = PolicyRefusal::NoSuchRevision(to_revision);
            if to_revision >= policy.revision {
                return Err(gone.into());
            }
            let earlier = backend.app_policy_at(to_revision).await?.ok_or(gone)?;
            let edited = restore(policy, &earlier, editor, &maker)?;
            Ok((edited, ChangeCause::Restored { to_revision }))
        }
        // `not_on_these` answered these.
        (PolicyDraft::Setup(_), Some(_)) | (_, None) => {
            Err(PolicyRefusal::NoSuchRevision(0).into())
        }
    }
}

/// Why `draft`, made on `base_revision`, is not for the rules as they are now; None when it is.
pub(super) fn not_on_these(
    policy: Option<&AppPolicy>,
    base_revision: u32,
    draft: &PolicyDraft,
) -> Option<AppPolicyResponse> {
    match (policy, draft) {
        (None, PolicyDraft::Setup(_)) => None,
        (Some(policy), PolicyDraft::Setup(_)) => Some(AppPolicyResponse::AlreadySetUp {
            setup: policy.setup.clone(),
            revision: policy.revision,
        }),
        (None, _) => Some(AppPolicyResponse::Stale { revision: 0 }),
        (Some(policy), _) if policy.revision != base_revision => Some(AppPolicyResponse::Stale {
            revision: policy.revision,
        }),
        (Some(_), _) => None,
    }
}
