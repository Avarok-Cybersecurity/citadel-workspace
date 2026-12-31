//! The apps every workspace is provisioned with (Calendar design §3.2), pure: what provisioning
//! does with a release the server was built with.
//!
//! A glue-ABI release (its module is in the UI bundle, so the server carries only the signed
//! manifest), which `verify_listing_with` accepts only under one of the `trusted` first-party
//! keys, and which supports the `workspace` scope, is installed for the whole workspace. It is
//! granted what it requires; an optional capability is left for an admin to grant, as at any
//! install.
//!
//! A release on an app ABI, signed by one of the `trusted` keys, is listed: the server carries its
//! module (`SignedBundle::module`, checked against the manifest's artifact) and stores it. One of
//! `PREINSTALLED_APPS` is then installed as a glue release is, and may require only what is on for
//! every app by default (`Capability::everyday`), since nobody is asked. Any other an admin
//! installs where they choose, consenting to what it asks, as for any listing.

use super::artifact::check_artifact_bytes;
use super::install::{grant_details, is_first_party_in, stores_module, verify_listing_with};
use super::rules::{check_grant, provisioning_holds};
use citadel_workspace_types::apps::{Capability, ScopeKind};
use citadel_workspace_types::apps_install::{AppsRefusal, GrantDetails};
use citadel_workspace_types::apps_manifest::AppManifest;
use std::collections::BTreeSet;

/// The app-ABI apps every workspace has from the start; every other one is only listed.
pub const PREINSTALLED_APPS: &[&str] = &["net.avarok.notepad"];

/// A signed release: the exact manifest bytes, the `app.mldsa.sig` text and, for a release whose
/// module the server stores (`install::stores_module`), that module. A glue release has none:
/// its module is in the UI bundle.
#[derive(Debug, Clone, Copy)]
pub struct SignedBundle<'a> {
    pub manifest: &'a [u8],
    pub signature: &'a str,
    pub module: Option<&'a [u8]>,
}

/// What provisioning installs a release with.
#[derive(Debug)]
pub struct ProvisionPlan {
    pub manifest: AppManifest,
    pub granted: BTreeSet<Capability>,
    pub details: GrantDetails,
}

/// What provisioning does with a release.
#[derive(Debug)]
pub enum Provisioning<'a> {
    /// Installed for the whole workspace: a glue release, or a preinstalled one on an app ABI,
    /// with the `module` to store for it.
    Install {
        plan: ProvisionPlan,
        module: Option<&'a [u8]>,
    },
    /// A release on an app ABI: listed, with `module` (checked against its manifest) stored.
    List {
        manifest: AppManifest,
        module: &'a [u8],
    },
}

impl<'a> Provisioning<'a> {
    pub fn manifest(&self) -> &AppManifest {
        match self {
            Self::Install { plan, .. } => &plan.manifest,
            Self::List { manifest, .. } => manifest,
        }
    }

    /// The module the server stores for it.
    pub fn module(&self) -> Option<&'a [u8]> {
        match self {
            Self::Install { module, .. } => *module,
            Self::List { module, .. } => Some(module),
        }
    }
}

/// What may be done with `bundle`, with `trusted` as the first-party keys.
pub fn plan_provisioning<'a>(
    bundle: &SignedBundle<'a>,
    trusted: &[&str],
) -> Result<Provisioning<'a>, AppsRefusal> {
    let manifest = verify_listing_with(bundle.manifest, bundle.signature, trusted)?;
    if stores_module(&manifest) {
        let module = carried_module(&manifest, bundle.module, trusted)?;
        if !PREINSTALLED_APPS.contains(&manifest.id.as_str()) {
            return Ok(Provisioning::List { manifest, module });
        }
        if let Some(asked) = manifest.capabilities.iter().find(|r| !r.cap.everyday()) {
            return Err(AppsRefusal::InvalidManifest(format!(
                "a preinstalled app asks for {:?}, which someone has to agree to",
                asked.cap
            )));
        }
        let plan = plan_install(manifest)?;
        return Ok(Provisioning::Install {
            plan,
            module: Some(module),
        });
    }
    if bundle.module.is_some() {
        return Err(AppsRefusal::InvalidManifest(
            "a glue release's module is in the UI bundle: the server carries none".to_string(),
        ));
    }
    let plan = plan_install(manifest)?;
    Ok(Provisioning::Install { plan, module: None })
}

/// `manifest` installed for the whole workspace, granted what it requires.
fn plan_install(manifest: AppManifest) -> Result<ProvisionPlan, AppsRefusal> {
    if !manifest.scopes.contains(&ScopeKind::Workspace) {
        return Err(AppsRefusal::ScopeNotSupported);
    }
    let granted: BTreeSet<Capability> = manifest
        .capabilities
        .iter()
        .filter(|r| !r.optional)
        .map(|r| r.cap)
        .collect();
    check_grant(&manifest.capabilities, &granted, &provisioning_holds, true)?;
    Ok(ProvisionPlan {
        details: grant_details(&manifest, &granted),
        granted,
        manifest,
    })
}

/// The module of a verified app-ABI release: the one its manifest names, a first-party key
/// having signed it.
fn carried_module<'a>(
    manifest: &AppManifest,
    module: Option<&'a [u8]>,
    trusted: &[&str],
) -> Result<&'a [u8], AppsRefusal> {
    if !is_first_party_in(trusted, &manifest.publisher.mldsa65_public_key) {
        return Err(AppsRefusal::InvalidManifest(
            "a provisioned release is signed by a first-party key".to_string(),
        ));
    }
    let module = module.ok_or(AppsRefusal::ArtifactUnreachable)?;
    check_artifact_bytes(&manifest.artifact, module)?;
    Ok(module)
}
