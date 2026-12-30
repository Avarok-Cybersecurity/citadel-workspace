//! Saving the rules about apps, and what follows: the history, everyone told, and internal HTTP
//! ended for whoever may no longer use the app it is for. Every save is made under `APPS_LOCK`,
//! by the caller that read the revision it replaces.

use super::apps::{Caller, Step};
use super::apps_gather::effective_reach;
use super::apps_ihttp_end::{end_member_relay, with_relay};
use super::telemetry::now_ms;
use crate::kernel::app_policy::edit::{within_policy_bounds, Edited};
use crate::kernel::app_policy::reach::allowed_of;
use crate::kernel::app_policy::resolve::grown;
use crate::kernel::apps::facts::authority_node;
use crate::kernel::apps::ihttp_relay_end::RelayUse;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::{WorkspaceProtocolResponse, WORKSPACE_ROOT_ID};
use citadel_logging::warn;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::app_needs::needs_of;
use citadel_workspace_types::app_policy_answers::{AppPolicyResponse, ChangeCause, PolicyRecord};
use citadel_workspace_types::apps::Capability;
use citadel_workspace_types::apps_manifest::AppManifest;
use citadel_workspace_types::apps_responses::AppsResponse;

/// Save what `caller` made, for `cause`.
pub(super) async fn save<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    edited: &Edited,
    cause: ChangeCause,
    request_id: &str,
) -> Result<(), NetworkError> {
    let record = PolicyRecord {
        revision: edited.policy.revision,
        by: caller.user.to_string(),
        at_ms: caller.now,
        request_id: request_id.to_string(),
        cause,
        changes: edited.changes.clone(),
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.save_app_policy(&edited.policy, &record).await
}

/// Tell every session the rules are at `revision`. `InstallsChanged` is for a page that does not
/// know about them: it reads its installs again, and is refused what it may no longer run.
pub(super) fn announce<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    revision: u32,
) {
    let changed = AppsResponse::AppPolicy(AppPolicyResponse::Changed { revision });
    for notice in [changed, AppsResponse::InstallsChanged] {
        kernel.broadcast_to_workspace(
            WorkspaceProtocolResponse::Apps(notice),
            None,
            WORKSPACE_ROOT_ID.to_string(),
        );
    }
}

/// Whether the member may still use the relay as `used` says.
async fn still_allowed<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    used: &RelayUse,
) -> Result<bool, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let Some(install) = backend.app_install(&used.install_id).await? else {
        return Ok(false);
    };
    let node = authority_node(&install.scope, WORKSPACE_ROOT_ID);
    let (effective, reach) = effective_reach(kernel, &install, &used.username, node).await?;
    Ok(match &used.calls {
        None => effective.contains(&Capability::IhttpServe),
        Some(app_id) => {
            let target = vec![app_id.clone()];
            let target = allowed_of(reach.as_ref(), Capability::IhttpCall, target);
            effective.contains(&Capability::IhttpCall) && !target.is_empty()
        }
    })
}

/// End the relayed internal HTTP of every member who may no longer use the install it is for.
pub(super) async fn end_disallowed_relay<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    let uses = with_relay(kernel, |relay| relay.in_use());
    for used in uses {
        if !still_allowed(kernel, &used).await? {
            end_member_relay(kernel, &used.install_id, &used.username, now_ms()?);
        }
    }
    Ok(())
}

/// Write into the standing entries what the app in `manifest`, now installed, asks for. The
/// check takes it in as it is (`AppReach::under`); this is for whoever reads the rules. The
/// caller holds `APPS_LOCK`. The install stands whether or not the entries have room.
pub(super) async fn grow_for<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    manifest: &AppManifest,
    caller: &Caller<'_>,
) -> Step<()> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let Some(policy) = backend.app_policy().await? else {
        return Ok(());
    };
    let Some(met) = needs_of(manifest).ok() else {
        return Ok(());
    };
    let grew = grown(&policy, &met).and_then(|grew| match grew {
        None => Ok(None),
        Some((policy, changes)) => {
            within_policy_bounds(&policy)?;
            Ok(Some(Edited { policy, changes }))
        }
    });
    match grew {
        Ok(None) => Ok(()),
        Ok(Some(edited)) => {
            let cause = ChangeCause::Grew {
                app_id: manifest.id.clone(),
            };
            save(kernel, caller, &edited, cause, "").await?;
            announce(kernel, edited.policy.revision);
            Ok(())
        }
        Err(why) => {
            warn!(target: "citadel", "[APPS] A standing rule has no room for {}: {why:?}", manifest.id);
            Ok(())
        }
    }
}
