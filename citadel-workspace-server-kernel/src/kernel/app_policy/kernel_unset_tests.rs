//! Before the rules are set up a workspace decides by its members' roles, and nothing is stored.
//! That those decisions are the ones made before is every other test of `kernel::apps`, which
//! run unchanged; here is that nothing but a setup leaves that state.

use super::test_policy::*;
use crate::kernel::apps::test_manifests::refused;
use crate::kernel::apps::test_support::apps_keys;
use crate::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_types::app_policy::{PolicyEffect, PolicySubject};
use citadel_workspace_types::app_policy_answers::AppPolicyResponse;
use citadel_workspace_types::app_policy_protocol::*;
use citadel_workspace_types::apps::{Capability, InstallScope};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};

#[tokio::test]
async fn reading_and_editing_before_setup_store_nothing() {
    let (kernel, id) = with_app(false).await;
    let stored = apps_keys(&kernel);
    let AppPolicyResponse::Policy { policy, apps } =
        policy_ask(&kernel, "boss", AppPolicyRequest::Get).await
    else {
        panic!("no policy")
    };
    assert_eq!(policy, None);
    assert_eq!(apps.len(), 1);
    assert!(
        apps[0].installed
            && apps[0]
                .needs
                .required
                .contains(&grant("app:com.acme.kanban"))
    );
    let mine = AppPolicyRequest::CheckForMe {
        apps: vec![AppRef::Install(id)],
    };
    let unset = AppPolicyResponse::ForMe {
        revision: 0,
        answers: vec![],
    };
    assert_eq!(policy_ask(&kernel, "alice", mine).await, unset);
    let block = change(
        PolicySubject::Everyone,
        vec![rule(PolicyEffect::Block, &["app:com.acme.kanban"])],
    );
    let stale = AppPolicyResponse::Stale { revision: 0 };
    assert_eq!(edit(&kernel, "boss", block).await, stale);
    let restore = AppPolicyRequest::Restore {
        base_revision: 0,
        to_revision: 0,
        request_id: "r".into(),
    };
    assert_eq!(policy_ask(&kernel, "boss", restore).await, stale);
    assert_eq!(apps_keys(&kernel), stored);
}

/// Roles still say who installs what, which a workspace with rules no longer asks.
#[tokio::test]
async fn roles_still_decide_an_install() {
    let (kernel, _) = with_app(false).await;
    let caps = [Capability::Canvas, Capability::StorageUser];
    let mine = InstallScope::SelfOnly("alice".into());
    let answer = try_install(&kernel, "alice", &route_spec(false), mine, &caps).await;
    let needed = AppsRefusal::CapabilityNotGrantable(Capability::StorageUser);
    assert_eq!(refused(&answer), Some(&needed));
}

#[tokio::test]
async fn the_server_says_it_keeps_rules_about_apps() {
    let (kernel, _) = with_app(false).await;
    let request = WorkspaceProtocolRequest::GetServerCapabilities;
    let answer = process_command_with_user(&kernel, &request, "alice").await;
    let Ok(WorkspaceProtocolResponse::ServerCapabilities { app_policy, .. }) = answer else {
        panic!("{answer:?}")
    };
    assert_eq!(app_policy, Some(true));
}
