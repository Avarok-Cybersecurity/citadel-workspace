//! `Consent`: someone with authority accepts the version an install waits on, with this grant and
//! this signer.

use super::app_policy_facts::consenting_reach;
use super::app_policy_save::grow_for;
use super::apps::{audit_entry, finish, Answer, Caller, Halt};
use super::apps_gather::{installer_snapshot, snapshot};
use super::apps_ihttp_end::end_install_relay;
use super::apps_lifecycle::{authorised, reread};
use super::apps_update::advance;
use crate::kernel::apps::facts::authority_node;
use crate::kernel::apps::install::{grant_details, is_first_party, verify_listing};
use crate::kernel::apps::rules::{check_grant, check_grant_by};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::apps_store::APPS_LOCK;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::apps::Capability;
use citadel_workspace_types::apps_install::{AppsRefusal, InstallState};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::{AppsAuditEvent, AppsResponse};
use std::collections::BTreeSet;

pub(super) async fn consent<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    caller: &Caller<'_>,
    request: &AppsRequest,
) -> Answer {
    let AppsRequest::Consent {
        install_id,
        version,
        granted,
        pinned_publisher_key,
    } = request
    else {
        return finish(Err(AppsRefusal::Unavailable.into()));
    };
    let granted: BTreeSet<Capability> = granted.iter().copied().collect();
    let step = async {
        let install = authorised(kernel, caller, install_id, false).await?;
        let backend = &kernel.domain_operations.backend_tx_manager;
        let pending = backend.app_pending(&install.id).await?;
        let waiting =
            matches!(&install.state, InstallState::NeedsConsent { version: v, .. } if v == version);
        let pending = pending
            .filter(|_| waiting)
            .ok_or(AppsRefusal::Unavailable)?;
        let release = backend
            .app_release(&pending.release.manifest_sha256)
            .await?
            .ok_or(AppsRefusal::Unavailable)?;
        let manifest = verify_listing(release.manifest.as_bytes(), &release.signature)?;
        if &pending.publisher_key != pinned_publisher_key {
            return Err(AppsRefusal::BadSignature.into());
        }
        let authority = authority_node(&install.scope, WORKSPACE_ROOT_ID);
        let first_party = is_first_party(&pending.publisher_key);
        if let Some(reach) = consenting_reach(kernel, &install, &manifest).await? {
            reach.runs()?;
            let allowed = |cap| reach.has(cap);
            check_grant_by(&manifest.capabilities, &granted, &allowed, first_party)?;
        } else {
            let installer = installer_snapshot(kernel, &install, authority).await?;
            let acting = snapshot(kernel, caller.user, authority).await?;
            for held in [installer, acting] {
                let holds = |p| held.holds(p);
                check_grant(&manifest.capabilities, &granted, &holds, first_party)?;
            }
        }

        let _guard = APPS_LOCK.lock().await;
        let mut install = reread(kernel, install_id).await?;
        let still = backend.app_pending(&install.id).await?;
        if still.as_ref() != Some(&pending) {
            return Err(AppsRefusal::Unavailable.into());
        }
        let replaced = advance(&mut install, &pending.release);
        install.pinned_publisher_key = pending.publisher_key.clone();
        install.details = grant_details(&manifest, &granted);
        install.granted = granted.clone();
        backend.save_app_install(&install).await?;
        backend.save_app_pending(&install.id, None).await?;
        grow_for(kernel, &manifest, caller).await?;
        end_install_relay(kernel, &install.id, caller.now);
        if let Some(replaced) = replaced {
            backend
                .sweep_apps_releases(&[replaced.manifest_sha256], &[replaced.artifact_sha256])
                .await?;
        }
        let event = AppsAuditEvent::Consented {
            version: version.clone(),
        };
        let entry = audit_entry(
            caller.now,
            caller.user,
            &install.app_id,
            Some(&install.id),
            event,
        );
        backend.push_apps_audit([entry]).await?;
        Ok::<_, Halt>(AppsResponse::Consented { install })
    };
    finish(step.await)
}
