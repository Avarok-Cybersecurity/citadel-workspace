//! Taking patches by itself. The server looks when an app has another release: when it starts
//! with new first-party releases, and when a version is published in the workspace registry.
//! Nothing polls and no timer runs, so a workspace that sleeps is not woken for it.
//!
//! The installs are looked at a few at a time, on a task of their own, with a pause between: a
//! large workspace starts and answers as fast as a small one. How far it got is stored
//! (`apps_update_store`), so a server that stops in the middle carries on when it starts again.
//! Two looking at once is harmless: each install is decided again under `APPS_LOCK`.

use super::apps::{Caller, Halt};
use super::apps_offer::Offered;
use super::apps_update::{take, Taking};
use super::telemetry::now_ms;
use crate::kernel::apps::auto_update::{plan, Plan};
use crate::kernel::apps::records::StoredRelease;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use crate::kernel::transaction::apps_update_store::UpdatesDue;
use crate::{WorkspaceProtocolResponse, WORKSPACE_ROOT_ID};
use citadel_app_signature::sha256;
use citadel_logging::{error, info, warn};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::apps_install::{AppInstall, ListingSource};
use citadel_workspace_types::apps_manifest::AppManifest;
use citadel_workspace_types::apps_responses::AppsResponse;
use std::time::Duration;

/// Who the audit log names for an update nobody pressed.
pub const UPDATES_ACTOR: &str = "workspace-updates";
const INSTALLS_PER_STEP: usize = 16;
const PAUSE_BETWEEN_STEPS: Duration = Duration::from_millis(100);

/// The newest release the server itself holds for `install`: its registry entry's, or the one
/// it was built with. None if there is none that reads.
pub(super) async fn newest_held<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    install: &AppInstall,
) -> Result<Option<Offered>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let release: Option<StoredRelease> = match &install.source {
        ListingSource::WorkspaceRegistry { entry_id } => {
            match backend.registry_entry(entry_id).await? {
                Some(entry) => backend.app_release(&entry.release.manifest_sha256).await?,
                None => None,
            }
        }
        _ => backend
            .first_party_releases()
            .await?
            .remove(&install.app_id),
    };
    Ok(release.and_then(|release| {
        let manifest = AppManifest::from_bytes(release.manifest.as_bytes())
            .inspect_err(|why| {
                warn!(target: "citadel", "[APPS] The newest release of {} does not read: {why}", install.app_id)
            })
            .ok()?;
        Some(Offered {
            manifest_sha256: hex::encode(sha256(release.manifest.as_bytes())),
            manifest,
            release,
            source: install.source.clone(),
        })
    }))
}

/// What the server does about `offered` for `install`, by what is stored now.
pub(super) async fn planned<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    install: &AppInstall,
    offered: &Offered,
) -> Result<Plan, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let running = super::apps_host_net_grant::running_manifest(kernel, install).await?;
    let settings = backend.update_settings(&install.id).await?;
    // The App Registry's list is not read yet, so no version of its is withdrawn here.
    let list = None;
    let candidate = &offered.manifest;
    Ok(plan(install, running.as_ref(), candidate, &settings, list))
}

/// Whether `id` was updated.
async fn look_at<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    due: &UpdatesDue,
    id: &str,
) -> Result<bool, Halt> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let install = backend.app_install(id).await?;
    let Some(install) = install.filter(|install| due.apps.contains(&install.app_id)) else {
        return Ok(false);
    };
    let Some(offered) = newest_held(kernel, &install).await? else {
        return Ok(false);
    };
    if planned(kernel, &install, &offered).await? != Plan::Take {
        return Ok(false);
    }
    let caller = Caller {
        user: UPDATES_ACTOR,
        cid: None,
        now: now_ms()?,
    };
    let answer = take(kernel, &caller, &install, offered, Taking::ByItself).await?;
    Ok(matches!(answer, AppsResponse::Updated { .. }))
}

/// Look at the next few installs. False when there are none left.
async fn step<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<bool, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let (due, next) = {
        let _guard = APPS_LOCK.lock().await;
        let due = match backend.updates_due().await? {
            Some(due) => due,
            None => {
                let mut apps: std::collections::BTreeSet<String> =
                    backend.first_party_releases().await?.into_keys().collect();
                apps.extend(
                    backend
                        .registry_entries()
                        .await?
                        .into_iter()
                        .map(|e| e.entry_id),
                );
                let due = UpdatesDue {
                    apps,
                    after: None,
                    marks: 0,
                };
                backend.save_updates_due(&due).await?;
                due
            }
        };
        if due.apps.is_empty() {
            return Ok(false);
        }
        let after = due.after.as_ref();
        let next = backend.app_installs_after(after, INSTALLS_PER_STEP).await?;
        (due, next)
    };
    let mut updated = 0;
    for (_, id) in &next {
        match look_at(kernel, &due, id).await {
            Ok(taken) => updated += usize::from(taken),
            Err(Halt::Refused(why)) => {
                info!(target: "citadel", "[APPS] Install {id} was not updated: {why:?}")
            }
            Err(Halt::Failed(e)) => {
                error!(target: "citadel", "[APPS] Install {id} could not be updated: {e:?}")
            }
        }
    }
    if updated > 0 {
        kernel.broadcast_to_workspace(
            WorkspaceProtocolResponse::Apps(AppsResponse::InstallsChanged),
            None,
            WORKSPACE_ROOT_ID.to_string(),
        );
    }
    let _guard = APPS_LOCK.lock().await;
    // Another release came meanwhile, or another task looked: what it stored stands.
    if backend.updates_due().await?.as_ref() == Some(&due) {
        let apps = match next.is_empty() {
            true => Default::default(),
            false => due.apps,
        };
        let after = next.last().cloned();
        let marks = due.marks;
        backend
            .save_updates_due(&UpdatesDue { apps, after, marks })
            .await?;
    }
    Ok(true)
}

/// Look at every install that is due, a few at a time.
pub(crate) async fn run_due<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    while step(kernel).await? {
        crate::platform::sleep(PAUSE_BETWEEN_STEPS).await;
    }
    Ok(())
}

/// `run_due` on a task of its own.
pub(crate) fn start<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    let kernel = kernel.clone();
    crate::platform::spawn(async move {
        if let Err(e) = run_due(&kernel).await {
            error!(target: "citadel", "[APPS] Looking for updates stopped, to go on when the server starts: {e:?}");
        }
    });
}
