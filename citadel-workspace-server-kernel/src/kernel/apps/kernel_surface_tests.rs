//! An installer's choice of surfaces through the kernel: kept only when it turns some declared
//! surface off, listed to whoever sees the install, refused when it names an undeclared surface
//! or none, and gone with the install.

use super::test_manifests::*;
use super::test_support::{ask, workspace, Kernel};
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::apps_surfaces::{AppSurface as S, SurfaceChoice};
use serde_json::json;

fn spec() -> Spec {
    Spec {
        capabilities: json!([{ "cap": "canvas", "why": "Draws", "optional": false }]),
        surfaces: json!(["node_tab", "side_panel", "top_bar"]),
        ..Spec::new("1.0.0")
    }
}

async fn install_with(kernel: &Kernel, surfaces: Option<Vec<S>>) -> AppsResponse {
    let (key, bytes, spec) = (publisher(1), wasm(1, 4096), spec());
    upload(kernel, "alice", &bytes).await;
    let mut request = install_request(
        &spec,
        &key,
        signed(&spec, &key, &bytes),
        InstallScope::SelfOnly("alice".into()),
        &[Capability::Canvas],
        false,
    );
    if let AppsRequest::Install {
        surfaces: chosen, ..
    } = &mut request
    {
        *chosen = surfaces.map(Box::new);
    }
    ask(kernel, "alice", request).await
}

async fn choices(kernel: &Kernel, user: &str) -> Vec<SurfaceChoice> {
    match ask(kernel, user, AppsRequest::ListSurfaceChoices).await {
        AppsResponse::SurfaceChoices { choices } => choices,
        other => panic!("not surface choices: {other:?}"),
    }
}

fn id_of(answer: &AppsResponse) -> String {
    match answer {
        AppsResponse::Installed { install } => install.id.clone(),
        other => panic!("not installed: {other:?}"),
    }
}

#[tokio::test]
async fn a_choice_that_turns_a_surface_off_is_listed_to_whoever_sees_the_install() {
    let kernel = workspace().await;
    let id = id_of(&install_with(&kernel, Some(vec![S::TopBar, S::NodeTab])).await);
    let expected = vec![SurfaceChoice {
        install_id: id,
        surfaces: vec![S::NodeTab, S::TopBar],
    }];
    assert_eq!(choices(&kernel, "alice").await, expected);
    // Bob is not reached by Alice's own install, so it does not exist for him.
    assert_eq!(choices(&kernel, "bob").await, []);
}

#[tokio::test]
async fn no_choice_or_every_surface_keeps_nothing() {
    let kernel = workspace().await;
    id_of(&install_with(&kernel, Some(vec![S::NodeTab, S::SidePanel, S::TopBar])).await);
    assert_eq!(choices(&kernel, "alice").await, []);
}

#[tokio::test]
async fn an_undeclared_surface_or_none_is_refused_and_nothing_is_installed() {
    let kernel = workspace().await;
    let stray = install_with(&kernel, Some(vec![S::NodeTab, S::ChatCard])).await;
    assert_eq!(
        refused(&stray),
        Some(&AppsRefusal::SurfaceNotDeclared(S::ChatCard))
    );
    let none = install_with(&kernel, Some(vec![])).await;
    assert_eq!(refused(&none), Some(&AppsRefusal::NoSurfaceChosen));
    // Control: the same install with a declared choice is made.
    assert!(installed(
        &install_with(&kernel, Some(vec![S::SidePanel])).await
    ));
}

#[tokio::test]
async fn the_choice_goes_with_the_install() {
    let kernel = workspace().await;
    let id = id_of(&install_with(&kernel, Some(vec![S::SidePanel])).await);
    let removed = ask(
        &kernel,
        "alice",
        AppsRequest::Uninstall {
            install_id: id.clone(),
            purge_storage: true,
        },
    )
    .await;
    assert!(
        matches!(removed, AppsResponse::Uninstalled { .. }),
        "{removed:?}"
    );
    let backend = &kernel.domain_operations.backend_tx_manager;
    assert_eq!(backend.surface_choice(&id).await.expect("read"), None);
}

#[tokio::test]
async fn the_installs_list_is_unchanged_on_the_wire_by_a_choice() {
    let kernel = workspace().await;
    id_of(&install_with(&kernel, Some(vec![S::NodeTab])).await);
    let listed = ask(&kernel, "alice", AppsRequest::ListInstalls).await;
    let AppsResponse::Installs { installs, .. } = &listed else {
        panic!("not installs: {listed:?}");
    };
    let wire = serde_json::to_value(&installs[0]).expect("serialises");
    // A page that predates surface choices reads every install record exactly; none gains a field.
    assert!(wire.get("surfaces").is_none(), "{wire}");
    assert_eq!(installs.len(), 1);
}
