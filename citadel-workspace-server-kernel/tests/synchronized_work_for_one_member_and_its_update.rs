//! synchronized.work added for one person. A Member may not allow what it asks for, so they ask
//! for it for themselves and an admin installs it as asked; it is then theirs alone. And an
//! install of 0.2.0 takes the committed release in place, with nothing new to consent to.

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::{AppInstall, HostNetGrant, InstallState};
use citadel_workspace_types::apps_manifest::AppManifest;
use citadel_workspace_types::apps_protocol::{AppsRequest, ListingOffer};
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::apps_social::{AskDecision, AskState};
use citadel_workspace_types::roles::MEMBER_ROLE_ID;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel as Kernel};
use common::workspace_test_utils::{create_test_kernel, TEST_ADMIN_USER_ID};
use first_party_signing::{committed, signed_json, Signed};
use serde_json::{json, Value};

mod first_party_signing;

const MANIFEST: &str = "apps/first-party/synchronized-work/manifest.json";
const MODULE: &str = "apps/first-party/synchronized-work/wasm/synchronized-work.wasm";

async fn ask(kernel: &Kernel, user: &str, request: AppsRequest) -> AppsResponse {
    let request = WorkspaceProtocolRequest::Apps(request);
    match process_command_with_user(kernel, &request, user).await {
        Ok(WorkspaceProtocolResponse::Apps(answer)) => answer,
        other => panic!("not an apps answer: {other:?}"),
    }
}

fn manifest_now() -> Value {
    serde_json::from_slice(&committed(MANIFEST)).expect("json")
}

/// The manifest as 0.2.0 had it where the two differ in what they may do.
fn manifest_of_0_2_0() -> Value {
    let mut old = manifest_now();
    old["version"] = json!("0.2.0");
    old["scopes"] = json!(["node", "node_tree"]);
    for asked in old["capabilities"].as_array_mut().expect("capabilities") {
        if asked["cap"] == "net.host" {
            asked["hosts"] = json!(["synchronized.work", "work.avarok.net"]);
        }
    }
    old
}

fn release(manifest: Value) -> Signed {
    let module = committed(MODULE);
    Signed {
        module: Some(module.clone()),
        ..signed_json(manifest, &module, "5a")
    }
}

fn offer(release: &Signed) -> ListingOffer {
    ListingOffer::Signed {
        manifest_bytes: release.manifest.clone(),
        signature: release.signature.clone(),
    }
}

/// An install of everything `release` asks for, as "Allow all" sends it.
fn install(release: &Signed, scope: InstallScope) -> AppsRequest {
    let manifest = AppManifest::from_bytes(&release.manifest).expect("a manifest");
    AppsRequest::Install {
        app_id: manifest.id,
        version: manifest.version,
        listing: offer(release),
        scope,
        granted: manifest.capabilities.iter().map(|c| c.cap).collect(),
        pinned_publisher_key: release.key.clone(),
        inject_requirement: false,
        surfaces: None,
    }
}

async fn workspace_with(releases: &[&Signed]) -> std::sync::Arc<Kernel> {
    let kernel = create_test_kernel().await;
    for release in releases {
        let bundles = [("synchronized-work", release.bundle())];
        kernel
            .provision_first_party_apps(&bundles, &[release.key.as_str()])
            .await
            .expect("provisioned");
    }
    for member in ["mia", "noa"] {
        insert_user_with_role(&kernel, member, MEMBER_ROLE_ID).await;
        join_root(&kernel, member).await;
    }
    kernel
}

async fn installs(kernel: &Kernel, user: &str) -> Vec<AppInstall> {
    match ask(kernel, user, AppsRequest::ListInstalls).await {
        AppsResponse::Installs { installs, .. } => installs,
        other => panic!("no installs: {other:?}"),
    }
}

async fn grant(kernel: &Kernel, user: &str, install_id: &str) -> Option<HostNetGrant> {
    let request = AppsRequest::HostNetGrant {
        install_id: install_id.to_string(),
        tag: 1,
    };
    match ask(kernel, user, request).await {
        AppsResponse::HostNetGrant { grant, .. } => grant,
        other => panic!("no grant answer: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_asks_for_it_for_themselves_and_has_it_alone() {
    let now = release(manifest_now());
    let kernel = workspace_with(&[&now]).await;
    let mine = InstallScope::SelfOnly("mia".to_string());

    let refused = ask(&kernel, "mia", install(&now, mine.clone())).await;
    assert!(matches!(refused, AppsResponse::Refused(_)), "{refused:?}");

    let request = AppsRequest::AskToInstall {
        listing: offer(&now),
        scope: mine.clone(),
        note: String::new(),
    };
    let AppsResponse::AskSent { ask: asked, .. } = ask(&kernel, "mia", request).await else {
        panic!("not asked")
    };
    let made = ask(&kernel, TEST_ADMIN_USER_ID, install(&now, mine.clone())).await;
    let AppsResponse::Installed { install } = made else {
        panic!("not installed for them: {made:?}")
    };
    assert_eq!(
        (&install.scope, &install.state),
        (&mine, &InstallState::Active)
    );
    let answer = AppsRequest::AnswerInstallAsk {
        ask_id: asked.id,
        decision: AskDecision::Approve {
            install_id: install.id.clone(),
        },
    };
    let AppsResponse::AskAnswered { ask: answered } =
        ask(&kernel, TEST_ADMIN_USER_ID, answer).await
    else {
        panic!("not answered")
    };
    assert!(matches!(answered.state, AskState::Approved { .. }));

    let theirs: Vec<String> = installs(&kernel, "mia")
        .await
        .into_iter()
        .map(|i| i.id)
        .collect();
    assert_eq!(theirs, std::slice::from_ref(&install.id));
    let granted = grant(&kernel, "mia", &install.id).await.expect("a grant");
    assert_eq!(granted.hosts, ["synchronized.work"]);
    assert_eq!(granted.servers, ["synchronized.work"]);
    assert!(grant(&kernel, "noa", &install.id).await.is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_install_of_0_2_0_takes_this_release_in_place() {
    let (old, now) = (release(manifest_of_0_2_0()), release(manifest_now()));
    let kernel = workspace_with(&[&old]).await;
    let page = InstallScope::Node(WORKSPACE_ROOT_ID.to_string());
    let made = ask(&kernel, TEST_ADMIN_USER_ID, install(&old, page)).await;
    let AppsResponse::Installed { install: had } = made else {
        panic!("0.2.0 was not installed: {made:?}")
    };

    kernel
        .provision_first_party_apps(&[("synchronized-work", now.bundle())], &[now.key.as_str()])
        .await
        .expect("provisioned");
    let update = AppsRequest::Update {
        install_id: had.id.clone(),
        listing: offer(&now),
    };
    ask(&kernel, TEST_ADMIN_USER_ID, update).await;

    let has = installs(&kernel, TEST_ADMIN_USER_ID).await;
    let [has] = has.as_slice() else {
        panic!("one install: {has:?}")
    };
    assert_eq!((&has.id, &has.scope), (&had.id, &had.scope));
    assert_eq!(has.state, InstallState::Active, "nothing to consent to");
    assert_eq!(json!(has.version), manifest_now()["version"]);
    assert_eq!(has.granted, had.granted);
    assert!(has.granted.contains(&Capability::NetHost));
    assert_eq!(has.details.host_network_hosts, ["synchronized.work"]);
}
