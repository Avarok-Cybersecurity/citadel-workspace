//! The apps the server knows: installed here, listed here, or Citadel's own as this workspace
//! recorded them. What a rule about "every app" is worked out over, and what a preview counts.

use super::app_policy_facts::{everyone, needs_in};
use super::apps_gather::installer_snapshot;
use crate::kernel::app_policy::effects::{covered, Person, SeenApp, SeenInstall};
use crate::kernel::app_policy::setup::InUse;
use crate::kernel::apps::facts::authority_node;
use crate::kernel::apps::rules::required_installer_permission;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::app_needs::AppNeeds;
use citadel_workspace_types::app_policy_answers::KnownApp;
use citadel_workspace_types::apps_install::InstallState;
use std::collections::BTreeMap;

/// The known apps by app id. An app known in several releases asks for what any of them does.
#[derive(Default)]
pub(super) struct KnownApps(BTreeMap<String, SeenApp>);

impl KnownApps {
    fn add(&mut self, name: &str, needs: AppNeeds) -> &mut SeenApp {
        let seen = self
            .0
            .entry(needs.app_id.clone())
            .or_insert_with(|| SeenApp {
                app: KnownApp {
                    name: name.to_string(),
                    installed: false,
                    first_party: false,
                    needs: needs.clone(),
                },
                installs: Vec::new(),
            });
        seen.app.needs.include(needs);
        seen
    }

    /// An app someone brought the listing of.
    pub(super) fn meet(&mut self, name: &str, needs: AppNeeds) {
        self.add(name, needs);
    }

    pub(super) fn needs(&self) -> Vec<AppNeeds> {
        self.0.values().map(|seen| seen.app.needs.clone()).collect()
    }

    pub(super) fn first_party(&self) -> Vec<AppNeeds> {
        let own = self.0.values().filter(|seen| seen.app.first_party);
        own.map(|seen| seen.app.needs.clone()).collect()
    }

    /// What the apps that run now use: of each, what its installs may still be granted, if that
    /// is enough for it to run.
    pub(super) fn in_use(&self) -> Vec<InUse> {
        let used = |seen: &SeenApp| {
            let mut runs = seen.installs.iter().filter(|i| i.runs_unruled());
            let first = runs.next()?;
            let (mut needs, mut used) = (first.needs.clone(), first.installer_may.clone());
            for install in runs {
                needs.include(install.needs.clone());
                used.extend(install.installer_may.iter().cloned());
            }
            Some(InUse { needs, used })
        };
        self.0.values().filter_map(used).collect()
    }

    pub(super) fn seen(self) -> Vec<SeenApp> {
        self.0.into_values().collect()
    }

    pub(super) fn listed(self) -> Vec<KnownApp> {
        self.0.into_values().map(|seen| seen.app).collect()
    }
}

/// The known apps, and every member.
pub(super) async fn known_apps<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(KnownApps, Vec<Person>), NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut known = KnownApps::default();
    for release in backend.first_party_releases().await?.values() {
        if let Some((manifest, needs)) = needs_in(&release.manifest) {
            known.add(&manifest.name, needs).app.first_party = true;
        }
    }
    for entry in backend.registry_entries().await? {
        let release = backend.app_release(&entry.release.manifest_sha256).await?;
        if let Some((manifest, needs)) = release.and_then(|r| needs_in(&r.manifest)) {
            known.add(&manifest.name, needs);
        }
    }
    let installs = backend.all_app_installs().await?;
    let (people, reaches) = everyone(kernel, &installs).await?;
    for (install, reaches) in installs.iter().zip(reaches) {
        let release = backend.app_release(&install.manifest_sha256).await?;
        let Some((manifest, needs)) = release.and_then(|r| needs_in(&r.manifest)) else {
            continue;
        };
        let authority = authority_node(&install.scope, WORKSPACE_ROOT_ID);
        let installer = installer_snapshot(kernel, install, authority).await?;
        let granted = covered(&needs, &|cap| install.granted.contains(&cap));
        let may = |cap| {
            install.granted.contains(&cap) && installer.holds(required_installer_permission(cap))
        };
        let installer_may = covered(&needs, &may);
        let suspended = matches!(install.state, InstallState::Suspended { .. });
        let seen = known.add(&manifest.name, needs.clone());
        seen.app.installed = true;
        if !suspended {
            seen.installs.push(SeenInstall {
                needs,
                granted,
                installer_may,
                reaches,
            });
        }
        if let Some(pending) = backend.app_pending(&install.id).await? {
            let next = backend
                .app_release(&pending.release.manifest_sha256)
                .await?;
            if let Some((manifest, needs)) = next.and_then(|r| needs_in(&r.manifest)) {
                known.add(&manifest.name, needs);
            }
        }
    }
    Ok((known, people))
}
