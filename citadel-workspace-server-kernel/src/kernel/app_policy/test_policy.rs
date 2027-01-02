//! What the tests of the rules about apps share: an app that can use every route the server
//! decides, installed for the workspace, and asking, setting up and editing as a member.

use crate::kernel::apps::test_manifests::*;
use crate::kernel::apps::test_runtime::{ask_on, API_HOST};
use crate::kernel::apps::test_support::Kernel;
use citadel_workspace_types::app_grant::AppGrant;
use citadel_workspace_types::app_policy::{PolicyEffect, PolicySubject, SetupChoice};
use citadel_workspace_types::app_policy_answers::AppPolicyResponse;
use citadel_workspace_types::app_policy_protocol::*;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use serde_json::json;
use std::collections::BTreeSet;

pub(crate) const APP: &str = "com.acme.kanban";
pub(crate) const PEER_SERVE: &str = "ihttp.p2p.serve";
/// The capabilities the app asks for beside `canvas`.
pub(crate) const ROUTE_CAPS: [Capability; 9] = [
    Capability::StorageUser,
    Capability::NetHost,
    Capability::NetServer,
    Capability::IhttpServe,
    Capability::IhttpCall,
    Capability::IhttpP2pServe,
    Capability::IhttpP2pCall,
    Capability::GroupTopicSubscribe,
    Capability::GroupTopicPublish,
];

pub(crate) fn grant(text: &str) -> AppGrant {
    AppGrant::parse(text).expect(text)
}

pub(crate) fn grants(texts: &[&str]) -> BTreeSet<AppGrant> {
    texts.iter().map(|text| grant(text)).collect()
}

/// An app with every route; it needs `storage.user`, and `ihttp.p2p.serve` if `needs_serving`.
pub(crate) fn route_spec(needs_serving: bool) -> Spec {
    let ask = |cap: &str| json!({ "cap": cap, "why": "Works", "optional": true });
    let with = |cap: &str, key: &str, list: &[&str]| {
        let mut asked = ask(cap);
        asked[key] = json!(list);
        asked
    };
    let mut storage = ask("storage.user");
    storage["optional"] = json!(false);
    let mut serving = with(PEER_SERVE, "routes", &["GET /cards"]);
    serving["optional"] = json!(!needs_serving);
    let mut spec = Spec::new("1.0.0");
    spec.capabilities = json!([
        { "cap": "canvas", "why": "Draws", "optional": false },
        storage,
        with("net.host", "hosts", &[API_HOST]),
        with("net.server", "hosts", &[API_HOST]),
        with("ihttp.serve", "routes", &["GET /cards"]),
        with("ihttp.call", "targets", &[]),
        serving,
        with("ihttp.p2p.call", "targets", &[]),
        with("group.topic.subscribe", "topics", &["pool"]),
        with("group.topic.publish", "topics", &["pool"]),
    ]);
    spec.limits["p2p"] = json!({ "max_fanout_concurrency": 4, "max_fanout_bytes": 65536, "max_fanout_ms": 5000, "max_response_bytes": 4096 });
    spec.limits["topics"] = json!({ "max_msg_bytes": 1024, "max_msgs_per_s": 2 });
    spec
}

pub(crate) fn module() -> Vec<u8> {
    wasm(1, 4096)
}

/// `who`'s install of `spec` at `scope`, granting `caps`.
pub(crate) async fn try_install(
    kernel: &Kernel,
    who: &str,
    spec: &Spec,
    scope: InstallScope,
    caps: &[Capability],
) -> AppsResponse {
    let key = publisher(1);
    let listing = signed(spec, &key, &module());
    let request = install_request(spec, &key, listing, scope, caps, false);
    ask_on(kernel, who, None, request).await
}

/// A workspace where boss installed the route app for everyone, with all it asks for.
pub(crate) async fn with_app(needs_serving: bool) -> (Kernel, String) {
    let kernel = workspace_serving(module()).await;
    let mut caps = vec![Capability::Canvas];
    caps.extend(ROUTE_CAPS);
    let spec = route_spec(needs_serving);
    match try_install(&kernel, "boss", &spec, InstallScope::Workspace, &caps).await {
        AppsResponse::Installed { install } => (kernel, install.id),
        other => panic!("not installed: {other:?}"),
    }
}

pub(crate) async fn policy_ask(
    kernel: &Kernel,
    who: &str,
    request: AppPolicyRequest,
) -> AppPolicyResponse {
    match ask_on(kernel, who, None, AppsRequest::AppPolicy(request)).await {
        AppsResponse::AppPolicy(response) => response,
        other => panic!("{other:?}"),
    }
}

pub(crate) fn setup_draft(choice: SetupChoice, keep_installed: bool) -> SetupDraft {
    SetupDraft {
        choice,
        keep_installed,
        leave_out: BTreeSet::new(),
        add: Vec::new(),
    }
}

pub(crate) async fn set_up(
    kernel: &Kernel,
    who: &str,
    choice: SetupChoice,
    keep: bool,
) -> AppPolicyResponse {
    let request = AppPolicyRequest::CompleteSetup {
        setup: setup_draft(choice, keep),
        request_id: format!("setup-by-{who}"),
    };
    policy_ask(kernel, who, request).await
}

pub(crate) fn rule(effect: PolicyEffect, texts: &[&str]) -> EntryDraft {
    EntryDraft {
        effect,
        selector: DraftSelector::Grants(grants(texts)),
    }
}

pub(crate) fn change(subject: PolicySubject, add: Vec<EntryDraft>) -> PolicyChange {
    PolicyChange {
        subject,
        add,
        remove: Vec::new(),
        default: None,
    }
}

pub(crate) async fn revision(kernel: &Kernel) -> u32 {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let policy = backend.app_policy().await.expect("read");
    policy.map_or(0, |policy| policy.revision)
}

/// `change` made by `who` on the rules as they are.
pub(crate) async fn edit(kernel: &Kernel, who: &str, change: PolicyChange) -> AppPolicyResponse {
    let base_revision = revision(kernel).await;
    let request = AppPolicyRequest::Set {
        base_revision,
        change,
        request_id: format!("edit-{base_revision}"),
    };
    policy_ask(kernel, who, request).await
}

pub(crate) fn saved(response: &AppPolicyResponse) -> Option<u32> {
    match response {
        AppPolicyResponse::Saved { policy } => Some(policy.revision),
        _ => None,
    }
}

pub(crate) fn member(username: &str) -> PolicySubject {
    PolicySubject::Member(username.to_string())
}

pub(crate) fn role(id: &str) -> PolicySubject {
    PolicySubject::Role(id.to_string())
}
