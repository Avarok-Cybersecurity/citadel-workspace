//! An update that asks for more, and an ask for an app, where the rules decide.

use super::test_policy::*;
use crate::kernel::apps::test_manifests::*;
use crate::kernel::apps::test_runtime::ask_on;
use crate::kernel::apps::test_support::Kernel;
use citadel_workspace_types::app_policy::PolicyEffect::{Allow, Block};
use citadel_workspace_types::app_policy::{PolicySubject::Everyone, SetupChoice};
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::{AppInstall, AppsRefusal, InstallState};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;

const LEAST: [Capability; 2] = [Capability::Canvas, Capability::StorageUser];

/// alice's own install of 1.0.0, and 1.1.0, which needs device-to-device serving, offered to it.
async fn waiting() -> (Kernel, AppInstall) {
    let kernel = workspace_serving(module()).await;
    set_up(&kernel, "boss", SetupChoice::MostApps, false).await;
    let mine = InstallScope::SelfOnly("alice".into());
    let installed = try_install(&kernel, "alice", &route_spec(false), mine, &LEAST).await;
    let AppsResponse::Installed { install } = installed else {
        panic!("{installed:?}")
    };
    let mut newer = route_spec(true);
    newer.version = "1.1.0";
    let request = AppsRequest::Update {
        install_id: install.id.clone(),
        listing: signed(&newer, &publisher(1), &module()),
    };
    let answer = ask_on(&kernel, "alice", None, request).await;
    let AppsResponse::Updated { install } = answer else {
        panic!("{answer:?}")
    };
    assert!(matches!(install.state, InstallState::NeedsConsent { .. }));
    assert_eq!(install.version, "1.0.0", "the old version goes on");
    (kernel, install)
}

async fn consent(kernel: &Kernel, install: &AppInstall, more: &[Capability]) -> AppsResponse {
    let request = AppsRequest::Consent {
        install_id: install.id.clone(),
        version: "1.1.0".into(),
        granted: [&LEAST[..], &[Capability::IhttpP2pServe], more].concat(),
        pinned_publisher_key: publisher(1).public_key_hex(),
    };
    ask_on(kernel, "alice", None, request).await
}

#[tokio::test]
async fn an_update_is_taken_once_the_rules_allow_what_it_needs() {
    let (kernel, install) = waiting().await;
    let refused_as = refused(&consent(&kernel, &install, &[]).await).cloned();
    let serving = Capability::IhttpP2pServe;
    assert_eq!(
        refused_as,
        Some(AppsRefusal::CapabilityNotGrantable(serving))
    );
    let allow = change(Everyone, vec![rule(Allow, &[PEER_SERVE])]);
    edit(&kernel, "boss", allow).await;
    let host = Capability::NetHost;
    let refused_as = refused(&consent(&kernel, &install, &[host]).await).cloned();
    let blocked = AppsRefusal::CapabilityNotGrantable(host);
    assert_eq!(refused_as, Some(blocked), "optional, and still off");
    let answer = consent(&kernel, &install, &[]).await;
    let AppsResponse::Consented { install } = answer else {
        panic!("{answer:?}")
    };
    assert_eq!(install.version, "1.1.0");
}

/// Who may change the asker's rules answers their ask, beside who installs for others.
#[tokio::test]
async fn an_ask_reaches_those_who_could_say_yes() {
    let kernel = workspace_serving(module()).await;
    set_up(&kernel, "boss", SetupChoice::MostApps, false).await;
    let block = change(member("alice"), vec![rule(Block, &["app:com.acme.kanban"])]);
    edit(&kernel, "boss", block).await;
    let request = AppsRequest::AskToInstall {
        listing: signed(&route_spec(false), &publisher(1), &module()),
        scope: InstallScope::SelfOnly("alice".into()),
        note: String::new(),
    };
    let answer = ask_on(&kernel, "alice", None, request).await;
    assert!(matches!(answer, AppsResponse::AskSent { .. }), "{answer:?}");
    for (who, asked) in [("boss", 1), ("mgr", 1), ("bob", 0), ("carol", 0)] {
        let AppsResponse::InstallAsks { to_answer, .. } =
            ask_on(&kernel, who, None, AppsRequest::ListInstallAsks).await
        else {
            panic!("no asks")
        };
        assert_eq!(to_answer.len(), asked, "{who}");
    }
}
