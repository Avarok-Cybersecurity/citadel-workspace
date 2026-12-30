//! Nobody widens their own rules, or those of someone at or above their position, by any request.

use super::test_policy::*;
use crate::kernel::apps::test_support::{apps_keys, Kernel};
use crate::WORKSPACE_ROOT_ID;
use citadel_workspace_types::app_policy::PolicyEffect::Allow;
use citadel_workspace_types::app_policy::{PolicyMode, PolicySubject, SetupChoice};
use citadel_workspace_types::app_policy_answers::{AppForMe, AppPolicyResponse, PolicyRefusal};
use citadel_workspace_types::app_policy_protocol::*;
use citadel_workspace_types::structs::Permission;

/// A locked workspace where `mgr` too may edit rules, at appadmin's place (260), above
/// installer (250) and members, below admin.
async fn two_editors() -> (Kernel, String) {
    let (kernel, id) = with_app(false).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut roles = backend.get_roles(WORKSPACE_ROOT_ID).await.unwrap();
    for role in roles.roles.iter_mut().filter(|r| r.id == "appadmin") {
        role.permissions.insert(Permission::ManageRoles);
    }
    backend.save_roles(WORKSPACE_ROOT_ID, &roles).await.unwrap();
    assert_eq!(
        saved(&set_up(&kernel, "boss", SetupChoice::LockedDown, false).await),
        Some(1)
    );
    (kernel, id)
}

fn open(subject: PolicySubject) -> PolicyChange {
    change(subject, vec![rule(Allow, &["app:com.acme.kanban"])])
}

#[tokio::test]
async fn an_editor_changes_only_the_rules_of_those_below() {
    let (kernel, _) = two_editors().await;
    let stored = apps_keys(&kernel);
    for above in [
        member("mgr"),
        role("appadmin"),
        member("boss"),
        role("admin"),
    ] {
        for change in [
            open(above.clone()),
            PolicyChange {
                default: Some(DefaultChange::To(PolicyMode::Everyday)),
                ..change(above.clone(), vec![])
            },
        ] {
            let answer = edit(&kernel, "mgr", change.clone()).await;
            let expected = PolicyRefusal::NotBelowYou(above.clone());
            assert_eq!(answer, AppPolicyResponse::Refused(expected.clone()));
            let request = AppPolicyRequest::Preview {
                base_revision: 1,
                draft: PolicyDraft::Change(change),
            };
            let answer = policy_ask(&kernel, "mgr", request).await;
            assert_eq!(answer, AppPolicyResponse::Refused(expected));
        }
    }
    assert_eq!(apps_keys(&kernel), stored, "a refusal writes nothing");
    for below in [
        member("alice"),
        role("member"),
        role("installer"),
        member("inst"),
    ] {
        let answer = edit(&kernel, "mgr", open(below.clone())).await;
        assert!(saved(&answer).is_some(), "{below:?}: {answer:?}");
    }
}

#[tokio::test]
async fn nobody_changes_their_own_rules() {
    let (kernel, _) = two_editors().await;
    let own = AppPolicyResponse::Refused(PolicyRefusal::NotBelowYou(member("boss")));
    assert_eq!(edit(&kernel, "boss", open(member("boss"))).await, own);
    for who in ["alice", "inst"] {
        let answer = edit(&kernel, who, open(member("bob"))).await;
        assert_eq!(
            answer,
            AppPolicyResponse::Refused(PolicyRefusal::NotAnEditor)
        );
    }
}

/// Putting earlier rules back changes the rules it changes, with the right to each of them.
#[tokio::test]
async fn restoring_is_no_way_around() {
    let (kernel, _) = two_editors().await;
    let lock = PolicyChange {
        default: Some(DefaultChange::To(PolicyMode::Locked)),
        ..change(role("appadmin"), vec![])
    };
    assert_eq!(saved(&edit(&kernel, "boss", lock).await), Some(2));
    let restore = |who| {
        let request = AppPolicyRequest::Restore {
            base_revision: 2,
            to_revision: 1,
            request_id: "back".into(),
        };
        policy_ask(&kernel, who, request)
    };
    let refused = PolicyRefusal::NotBelowYou(role("appadmin"));
    assert_eq!(restore("mgr").await, AppPolicyResponse::Refused(refused));
    assert_eq!(saved(&restore("boss").await), Some(3));
}

#[tokio::test]
async fn an_unknown_role_or_person_has_no_rules() {
    let (kernel, _) = two_editors().await;
    for nobody in [member("mallory"), role("ghost")] {
        let answer = edit(&kernel, "boss", open(nobody.clone())).await;
        let refused = PolicyRefusal::NoSuchSubject(nobody);
        assert_eq!(answer, AppPolicyResponse::Refused(refused));
    }
}

/// `CheckForMe` answers for the caller alone, and only about what they may see.
#[tokio::test]
async fn a_member_learns_only_their_own_answer() {
    let (kernel, id) = two_editors().await;
    edit(&kernel, "boss", open(member("alice"))).await;
    let check = |who| {
        let request = AppPolicyRequest::CheckForMe {
            apps: vec![
                AppRef::Install(id.clone()),
                AppRef::Install("no-such".into()),
            ],
        };
        policy_ask(&kernel, who, request)
    };
    for (who, runs) in [("alice", true), ("bob", false)] {
        let AppPolicyResponse::ForMe {
            revision: 2,
            answers,
        } = check(who).await
        else {
            panic!("no answer")
        };
        let [AppForMe::Checked {
            may_use, missing, ..
        }, AppForMe::Unavailable] = &answers[..]
        else {
            panic!("{answers:?}")
        };
        assert_eq!((*may_use, missing.is_empty()), (runs, runs), "{who}");
    }
    for request in [
        AppPolicyRequest::Get,
        AppPolicyRequest::ListChanges {
            before_revision: None,
            limit: 5,
        },
    ] {
        let answer = policy_ask(&kernel, "alice", request).await;
        assert_eq!(
            answer,
            AppPolicyResponse::Refused(PolicyRefusal::NotAnEditor)
        );
    }
}
