//! `AppsRequest::Updates`: how the installs the caller may update get newer versions, and which
//! are offered to them. What is offered is worked out from what is stored each time it is asked.

use super::apps::{finish, Answer, Caller, Step};
use super::apps_auto_update::{newest_held, planned, start};
use super::apps_lifecycle::authorised;
use super::apps_member::{installs_for, is_manager};
use crate::kernel::apps::auto_update::Plan;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::app_updates::{
    AppUpdatesRequest, AppUpdatesResponse, InstallUpdates, OfferReason, UpdateMode,
};
use citadel_workspace_types::apps_install::{AppInstall, AppsRefusal};
use citadel_workspace_types::apps_responses::AppsResponse;

/// How `install` is updated, and what is offered to the caller.
async fn updates_of<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    install: &AppInstall,
) -> Result<InstallUpdates, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let settings = backend.update_settings(&install.id).await?;
    let offer = match newest_held(kernel, install).await? {
        None => None,
        Some(offered) => {
            let version = &offered.manifest.version;
            match planned(kernel, install, &offered).await? {
                Plan::Nothing => None,
                Plan::Take => Some((OfferReason::NotYetTaken, Default::default())),
                Plan::Offer { why, adds } => Some((why, adds)),
            }
            .map(|(why, adds)| settings.offer(version, why, adds, caller.user))
        }
    };
    Ok(InstallUpdates {
        install_id: install.id.clone(),
        mode: settings.mode,
        offer,
    })
}

async fn list<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
) -> Step<AppUpdatesResponse> {
    let manager = is_manager(kernel, caller).await?;
    let mut installs = Vec::new();
    for install in installs_for(kernel, caller).await? {
        if manager || install.installed_by == caller.user {
            installs.push(updates_of(kernel, caller, &install).await?);
        }
    }
    Ok(AppUpdatesResponse::Installs(installs))
}

pub(super) async fn respond<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    request: &AppUpdatesRequest,
) -> Answer {
    let step = async {
        let (install_id, mode) = match request {
            AppUpdatesRequest::List => return list(kernel, caller).await,
            AppUpdatesRequest::SetMode { install_id, mode } => (install_id, Some(*mode)),
            AppUpdatesRequest::Told { install_id, .. } => (install_id, None),
        };
        let install = authorised(kernel, caller, install_id, false).await?;
        let backend = &kernel.domain_operations.backend_tx_manager;
        {
            let _guard = APPS_LOCK.lock().await;
            let mut settings = backend.update_settings(install_id).await?;
            if let AppUpdatesRequest::Told { version, .. } = request {
                let newest = newest_held(kernel, &install).await?;
                if newest.is_none_or(|newest| newest.manifest.version != *version) {
                    return Err(AppsRefusal::Unavailable.into());
                }
                settings.tell(version, caller.user);
            }
            settings.mode = mode.unwrap_or(settings.mode);
            backend.save_update_settings(install_id, &settings).await?;
            if mode == Some(UpdateMode::Automatic) {
                backend.mark_updates_due(&install.app_id).await?;
                start(kernel);
            }
        }
        let updates = updates_of(kernel, caller, &install).await?;
        Ok(AppUpdatesResponse::Saved(updates))
    };
    finish(step.await.map(AppsResponse::Updates))
}
