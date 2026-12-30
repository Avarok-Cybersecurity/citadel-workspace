//! `Update`, and the updates the server takes by itself (`apps_auto_update`). An update that asks
//! for nothing new is taken; one that does, or is signed by another key, waits for consent
//! (`apps_consent`) while the installed version keeps running.

use super::app_policy_save::grow_for;
use super::apps::{audit_entry, finish, Answer, Caller, Step};
use super::apps_auto_update::planned;
use super::apps_gather::gather;
use super::apps_host_net_grant::running_manifest;
use super::apps_ihttp_end::end_install_relay;
use super::apps_install::people;
use super::apps_lifecycle::{authorised, reread};
use super::apps_offer::{commit_artifact, obtain_artifact, resolve_offer, Offered};
use crate::kernel::apps::audience::scope_reach_within_audience;
use crate::kernel::apps::auto_update::Plan;
use crate::kernel::apps::facts::ViewsNeeded;
use crate::kernel::apps::records::{PendingRelease, ReleaseRef};
use crate::kernel::apps::update::{decide_update, require_newer, UpdateOutcome};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::apps_install::{
    AppInstall, AppsRefusal, InstallState, ListingSource, PreviousRelease,
};
use citadel_workspace_types::apps_protocol::ListingOffer;
use citadel_workspace_types::apps_responses::{AppsAuditEvent, AppsResponse};

/// An install takes updates from where it came from: its registry entry, or signed manifests.
fn offer_matches(install: &AppInstall, offer: &ListingOffer) -> bool {
    match (offer, &install.source) {
        (
            ListingOffer::Registry { entry_id },
            ListingSource::WorkspaceRegistry { entry_id: had },
        ) => entry_id == had,
        (ListingOffer::Registry { .. }, _) => false,
        (ListingOffer::Signed { .. } | ListingOffer::Countersigned(_), source) => {
            !matches!(source, ListingSource::WorkspaceRegistry { .. })
        }
    }
}

/// `install` now running `next`, the release it ran kept for a rollback.
pub(super) fn advance(install: &mut AppInstall, next: &ReleaseRef) -> Option<PreviousRelease> {
    let replaced = install.previous.take();
    install.previous = Some(PreviousRelease {
        version: install.version.clone(),
        manifest_sha256: install.manifest_sha256.clone(),
        artifact_sha256: install.artifact_sha256.clone(),
    });
    install.version = next.version.clone();
    install.manifest_sha256 = next.manifest_sha256.clone();
    install.artifact_sha256 = next.artifact_sha256.clone();
    install.state = InstallState::Active;
    replaced
}

pub(super) async fn update<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    install_id: &str,
    listing: &ListingOffer,
) -> Answer {
    let step = update_steps(kernel, caller, install_id, listing).await;
    if let Ok(AppsResponse::Updated { install }) = &step {
        // Active: the new release runs now (an update waiting on consent keeps the old one).
        if matches!(install.state, InstallState::Active) {
            end_install_relay(kernel, &install.id, caller.now);
        }
    }
    finish(step)
}

async fn update_steps<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    install_id: &str,
    listing: &ListingOffer,
) -> Step<AppsResponse> {
    let install = authorised(kernel, caller, install_id, false).await?;
    if !offer_matches(&install, listing) {
        return Err(AppsRefusal::Unavailable.into());
    }
    let offered = resolve_offer(kernel, caller, listing).await?;
    take(kernel, caller, &install, offered, Taking::Asked).await
}

/// Who takes an update.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Taking {
    /// The caller, who may update the install.
    Asked,
    /// The server: only while `auto_update::plan` says so, read again under the lock.
    ByItself,
}

/// `install` moved to `offered`, or left waiting for consent.
pub(super) async fn take<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    install: &AppInstall,
    offered: Offered,
    taking: Taking,
) -> Step<AppsResponse> {
    if offered.manifest_sha256 == install.manifest_sha256 {
        return Ok(AppsResponse::UpToDate {
            install_id: install.id.clone(),
        });
    }
    let manifest = &offered.manifest;
    require_newer(install, manifest)?;
    if !manifest.scopes.contains(&install.scope.kind()) {
        return Err(AppsRefusal::ScopeNotSupported.into());
    }
    let mut needed = ViewsNeeded::default();
    needed.audience(&manifest.audience).scope(&install.scope);
    let facts = gather(kernel, &people(kernel, &install.scope).await?, &needed).await?;
    scope_reach_within_audience(&install.scope, &manifest.audience, &facts.members, &facts)?;
    let artifact = obtain_artifact(kernel, caller, &manifest.artifact).await?;

    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = APPS_LOCK.lock().await;
    let mut install = reread(kernel, &install.id).await?;
    require_newer(&install, manifest)?;
    if taking == Taking::ByItself && planned(kernel, &install, &offered).await? != Plan::Take {
        return Ok(AppsResponse::UpToDate {
            install_id: install.id,
        });
    }
    commit_artifact(kernel, caller, &manifest.artifact.sha256, artifact).await?;
    backend
        .save_app_release(&offered.manifest_sha256, &offered.release)
        .await?;
    let next = ReleaseRef {
        version: manifest.version.clone(),
        manifest_sha256: offered.manifest_sha256.clone(),
        artifact_sha256: manifest.artifact.sha256.clone(),
    };
    let stale = backend.app_pending(&install.id).await?;
    let mut sweep = stale.map(|p| p.release).into_iter().collect::<Vec<_>>();
    let running = running_manifest(kernel, &install).await?;
    match decide_update(&install, running.as_ref(), manifest) {
        UpdateOutcome::Apply { granted, details } => {
            let from = install.version.clone();
            if let Some(replaced) = advance(&mut install, &next) {
                sweep.push(ReleaseRef {
                    version: replaced.version,
                    manifest_sha256: replaced.manifest_sha256,
                    artifact_sha256: replaced.artifact_sha256,
                });
            }
            install.granted = granted;
            install.details = details;
            backend.save_app_pending(&install.id, None).await?;
            grow_for(kernel, manifest, caller).await?;
            let event = AppsAuditEvent::Updated {
                from,
                to: next.version.clone(),
            };
            let entry = audit_entry(
                caller.now,
                caller.user,
                &install.app_id,
                Some(&install.id),
                event,
            );
            backend.push_apps_audit([entry]).await?;
        }
        UpdateOutcome::NeedsConsent(reason) => {
            let pending = PendingRelease {
                release: next.clone(),
                publisher_key: manifest.publisher.mldsa65_public_key.clone(),
            };
            backend
                .save_app_pending(&install.id, Some(&pending))
                .await?;
            install.state = InstallState::NeedsConsent {
                version: next.version.clone(),
                reason,
            };
        }
    }
    backend.save_app_install(&install).await?;
    let manifests: Vec<String> = sweep.iter().map(|r| r.manifest_sha256.clone()).collect();
    let artifacts: Vec<String> = sweep.iter().map(|r| r.artifact_sha256.clone()).collect();
    backend.sweep_apps_releases(&manifests, &artifacts).await?;
    Ok(AppsResponse::Updated { install })
}
