//! What the tests of updating installs share: a server built with a version of the app, installs
//! of it, and what the installs run and were offered.

use super::first_party::SignedBundle;
use super::test_manifests::*;
use super::test_support::{ask, Kernel};
use citadel_workspace_types::app_updates::*;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppInstall;
use citadel_workspace_types::apps_protocol::{AppsRequest, ListingOffer};
use citadel_workspace_types::apps_responses::{AppsAuditEvent, AppsResponse};

pub(crate) const CAPS: &[Capability] = &[Capability::Canvas, Capability::NodesRead];

/// The server built with `version` of the app, as provisioning records it.
pub(crate) async fn built_with(kernel: &Kernel, version: &'static str) {
    built_with_app(kernel, &Spec::new(version)).await;
}

pub(crate) async fn built_with_app(kernel: &Kernel, spec: &Spec) {
    let (key, module) = (publisher(1), wasm(1, 4096));
    let ListingOffer::Signed {
        manifest_bytes,
        signature,
    } = signed(spec, &key, &module)
    else {
        panic!("signed")
    };
    let bundle = SignedBundle {
        manifest: &manifest_bytes,
        signature: &signature,
        module: Some(&module),
    };
    let trusted = key.public_key_hex();
    kernel
        .provision_first_party_apps(&[("kanban", bundle)], &[trusted.as_str()])
        .await
        .expect("provisioned");
}

pub(crate) async fn install(
    kernel: &Kernel,
    who: &str,
    version: &'static str,
    scope: InstallScope,
) -> String {
    let (key, spec) = (publisher(1), Spec::new(version));
    let offer = signed(&spec, &key, &wasm(1, 4096));
    let request = install_request(&spec, &key, offer, scope, CAPS, false);
    match ask(kernel, who, request).await {
        AppsResponse::Installed { install } => install.id,
        other => panic!("{who}: {other:?}"),
    }
}

pub(crate) async fn read(kernel: &Kernel, id: &str) -> AppInstall {
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.app_install(id).await.unwrap().expect("installed")
}

pub(crate) async fn updates_logged(kernel: &Kernel) -> Vec<(String, String)> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let entries = backend.apps_audit().await.unwrap().into_iter();
    entries
        .filter(|e| matches!(e.event, AppsAuditEvent::Updated { .. }))
        .map(|e| (e.actor, e.install_id.unwrap()))
        .collect()
}

pub(crate) async fn updates(
    kernel: &Kernel,
    who: &str,
    request: AppUpdatesRequest,
) -> AppUpdatesResponse {
    match ask(kernel, who, AppsRequest::Updates(request)).await {
        AppsResponse::Updates(answer) => answer,
        other => panic!("{who}: {other:?}"),
    }
}

pub(crate) async fn offer(kernel: &Kernel, who: &str) -> Option<UpdateOffer> {
    match updates(kernel, who, AppUpdatesRequest::List).await {
        AppUpdatesResponse::Installs(mut installs) => installs.pop().expect("one install").offer,
        other => panic!("{other:?}"),
    }
}

pub(crate) async fn install_after_building(kernel: &Kernel, version: &'static str) -> String {
    built_with(kernel, version).await;
    install(kernel, "boss", version, InstallScope::Workspace).await
}
