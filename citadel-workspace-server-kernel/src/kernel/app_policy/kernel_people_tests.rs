//! A person's own rules go with their account, and when they become an Owner.

use super::test_policy::*;
use crate::kernel::app_policy::test_policy::member;
use crate::kernel::apps::test_support::Kernel;
use crate::kernel::command_processor::app_policy_people::drop_rules_without_a_person;
use crate::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_sdk::prelude::{DeRegistration, NetKernel, NodeResult};
use citadel_types::user::username_to_cid;
use citadel_workspace_types::app_policy::PolicyEffect::{Allow, Block};
use citadel_workspace_types::app_policy::{PolicyEffect, SetupChoice};
use citadel_workspace_types::app_policy_answers::*;
use citadel_workspace_types::app_policy_protocol::AppPolicyRequest;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};

/// A locked workspace with a rule about alice at revision 2, and one about bob at 3.
async fn ruled(effect: PolicyEffect) -> Kernel {
    let (kernel, _) = with_app(false).await;
    set_up(&kernel, "boss", SetupChoice::LockedDown, false).await;
    for (revision, who) in [(2, "alice"), (3, "bob")] {
        let rules = change(member(who), vec![rule(effect, &["app:com.acme.kanban"])]);
        assert_eq!(saved(&edit(&kernel, "boss", rules).await), Some(revision));
    }
    kernel
}

async fn people(kernel: &Kernel) -> Vec<String> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let policy = backend.app_policy().await.unwrap().unwrap();
    policy.members.into_keys().collect()
}

async fn restored(kernel: &Kernel, to_revision: u32) -> AppPolicyResponse {
    let request = AppPolicyRequest::Restore {
        base_revision: revision(kernel).await,
        to_revision,
        request_id: format!("to-{to_revision}"),
    };
    policy_ask(kernel, "boss", request).await
}

async fn last_change(kernel: &Kernel) -> PolicyRecord {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let at = revision(kernel).await;
    backend.app_policy_change(at).await.unwrap().unwrap()
}

async fn deregister(kernel: &Kernel, username: &str, success: bool) {
    let event = NodeResult::DeRegistration(DeRegistration {
        session_cid: username_to_cid(username),
        ticket_opt: None,
        success,
    });
    kernel.on_node_event_received(event).await.expect("handled");
}

async fn send(kernel: &Kernel, who: &str, request: WorkspaceProtocolRequest) {
    let answer = process_command_with_user(kernel, &request, who).await;
    let refused = matches!(answer, Ok(WorkspaceProtocolResponse::Error(_)) | Err(_));
    assert!(!refused, "{answer:?}");
}

/// The name is registered here all along, as it is once someone else has taken it.
#[tokio::test]
async fn whoever_takes_the_name_starts_without_rules() {
    let kernel = ruled(Allow).await;
    deregister(&kernel, "alice", false).await;
    assert_eq!(
        people(&kernel).await,
        ["alice", "bob"],
        "nothing was removed"
    );
    deregister(&kernel, "alice", true).await;
    assert_eq!(people(&kernel).await, ["bob"]);
    let record = last_change(&kernel).await;
    assert_eq!((record.revision, record.by.as_str()), (4, ""));
    assert_eq!(record.cause, ChangeCause::AccountGone);
    assert_eq!(record.changes[0].subject, member("alice"));
    assert_eq!(record.changes[0].removed.len(), 1);

    assert_eq!(saved(&restored(&kernel, 3).await), Some(5));
    assert_eq!(
        people(&kernel).await,
        ["bob"],
        "nor do earlier rules bring them"
    );
}

/// Rules only the earlier revisions hold are gone from them too.
#[tokio::test]
async fn rules_taken_back_before_do_not_return_either() {
    let kernel = ruled(Allow).await;
    assert_eq!(saved(&restored(&kernel, 1).await), Some(4));
    deregister(&kernel, "alice", true).await;
    assert_eq!(revision(&kernel).await, 4, "the rules now did not change");
    assert_eq!(saved(&restored(&kernel, 3).await), Some(5));
    assert_eq!(people(&kernel).await, ["bob"]);
}

/// No rules are made for a name nobody holds. That it is not found removes none: a start keeps
/// the ones there are.
#[tokio::test]
async fn a_name_nobody_holds_has_no_rules() {
    let kernel = ruled(Allow).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let gone = backend.get_user("alice").await.unwrap().unwrap();
    backend.remove_user("alice").await.unwrap();
    let rules = change(member("alice"), vec![rule(Allow, &["storage.user"])]);
    let refused = PolicyRefusal::NoSuchSubject(member("alice"));
    let answer = edit(&kernel, "boss", rules).await;
    assert_eq!(answer, AppPolicyResponse::Refused(refused));
    kernel.on_start().await.expect("started");
    backend.insert_user("alice".into(), gone).await.unwrap();
    assert_eq!(people(&kernel).await, ["alice", "bob"]);
}

/// Removed or banned, a member keeps the account, so nobody else can take the name: what was
/// blocked for them is still blocked if they are let back in.
#[tokio::test]
async fn a_member_let_back_in_is_ruled_as_before() {
    let kernel = ruled(Block).await;
    let user_id = || "alice".to_string();
    let remove = WorkspaceProtocolRequest::RemoveMember {
        user_id: user_id(),
        domain_id: None,
    };
    let unban = || WorkspaceProtocolRequest::Unban { user_id: user_id() };
    let ban = WorkspaceProtocolRequest::Ban { user_id: user_id() };
    for out in [remove, ban] {
        send(&kernel, "boss", out).await;
        send(&kernel, "boss", unban()).await;
        assert_eq!(people(&kernel).await, ["alice", "bob"]);
    }
}

#[tokio::test]
async fn an_owner_has_no_rules_of_their_own() {
    let kernel = ruled(Block).await;
    let claim = WorkspaceProtocolRequest::UpdateWorkspace {
        workspace_id: None,
        name: None,
        description: None,
        workspace_master_password: "a-master-password".into(),
        metadata: None,
    };
    send(&kernel, "alice", claim).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let alice = backend.get_user("alice").await.unwrap().unwrap();
    assert_eq!(alice.role_id_in(crate::WORKSPACE_ROOT_ID), Some("owner"));
    assert_eq!(people(&kernel).await, ["bob"]);
    let record = last_change(&kernel).await;
    assert_eq!(record.cause, ChangeCause::BecameOwner);
    assert_eq!((record.by.as_str(), record.changes.len()), ("alice", 1));
    // Rules on an Owner may not be edited, so putting back ones that had some would be refused.
    assert_eq!(saved(&restored(&kernel, 3).await), Some(5));
    drop_rules_without_a_person(&kernel, "", None)
        .await
        .unwrap();
    assert_eq!(revision(&kernel).await, 5, "nothing left to drop");
}
