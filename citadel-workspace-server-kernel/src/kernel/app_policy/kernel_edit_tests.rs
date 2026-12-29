//! Editing the rules: on the revision they were read at, once per request, and kept to put back.

use super::test_policy::*;
use crate::kernel::apps::test_support::{apps_keys, workspace, Kernel};
use crate::kernel::async_kernel::BroadcastMessage;
use crate::WorkspaceProtocolResponse;
use citadel_workspace_types::app_policy::PolicyEffect::{Allow, Block};
use citadel_workspace_types::app_policy::{PolicySubject::Everyone, SetupChoice};
use citadel_workspace_types::app_policy_answers::*;
use citadel_workspace_types::app_policy_protocol::*;
use citadel_workspace_types::apps_responses::AppsResponse;

async fn ready() -> Kernel {
    let kernel = workspace().await;
    set_up(&kernel, "boss", SetupChoice::MostApps, false).await;
    kernel
}

fn set(base_revision: u32, request_id: &str, change: PolicyChange) -> AppPolicyRequest {
    AppPolicyRequest::Set {
        base_revision,
        change,
        request_id: request_id.into(),
    }
}

fn block(text: &str) -> PolicyChange {
    change(Everyone, vec![rule(Block, &[text])])
}

#[tokio::test]
async fn of_two_edits_on_one_revision_the_second_is_stale() {
    let kernel = ready().await;
    let (one, two) = tokio::join!(
        policy_ask(&kernel, "boss", set(1, "a", block("chat.read"))),
        policy_ask(&kernel, "boss", set(1, "b", block("chat.send"))),
    );
    let answers = [one, two];
    assert_eq!(answers.iter().filter_map(saved).collect::<Vec<_>>(), [2]);
    assert!(answers.contains(&AppPolicyResponse::Stale { revision: 2 }));
    for wrong in [0, 1, 3] {
        let answer = policy_ask(&kernel, "boss", set(wrong, "c", block("log"))).await;
        assert_eq!(answer, AppPolicyResponse::Stale { revision: 2 });
    }
}

#[tokio::test]
async fn the_same_edit_sent_again_is_one_edit() {
    let kernel = ready().await;
    let edit = || policy_ask(&kernel, "boss", set(1, "a", block("chat.read")));
    let first = edit().await;
    let stored = apps_keys(&kernel);
    assert_eq!(edit().await, first);
    assert_eq!(apps_keys(&kernel), stored);
}

#[tokio::test]
async fn a_request_id_has_a_form() {
    let kernel = ready().await;
    let long = "a".repeat(MAX_REQUEST_ID_BYTES + 1);
    for id in ["", "a b", "é", &long] {
        let answer = policy_ask(&kernel, "boss", set(1, id, block("log"))).await;
        let refused = PolicyRefusal::Limit("request_id".into());
        assert_eq!(answer, AppPolicyResponse::Refused(refused), "{id:?}");
    }
}

/// Every session hears of a save, in the words a page that knows no rules acts on as well.
#[tokio::test]
async fn everyone_hears_that_the_rules_changed() {
    let kernel = ready().await;
    let mut rx = kernel.subscribe_broadcast();
    edit(&kernel, "boss", block("chat.read")).await;
    let mut heard = Vec::new();
    while let Ok(BroadcastMessage { response, .. }) = rx.try_recv() {
        if let WorkspaceProtocolResponse::Apps(notice) = response {
            heard.push(notice);
        }
    }
    let changed = AppsResponse::AppPolicy(AppPolicyResponse::Changed { revision: 2 });
    assert_eq!(heard, [changed, AppsResponse::InstallsChanged]);
}

#[tokio::test]
async fn the_history_shows_each_change_and_puts_rules_back() {
    let kernel = ready().await;
    edit(&kernel, "boss", block("chat.read")).await;
    let more = change(member("alice"), vec![rule(Allow, &["net.host"])]);
    edit(&kernel, "boss", more).await;
    let list = |before_revision, limit| {
        let request = AppPolicyRequest::ListChanges {
            before_revision,
            limit,
        };
        policy_ask(&kernel, "boss", request)
    };
    let AppPolicyResponse::Changes { changes } = list(None, 10).await else {
        panic!("no history")
    };
    let told: Vec<_> = changes
        .iter()
        .map(|c| (c.revision, c.changes[0].added.len()))
        .collect();
    assert_eq!(told, [(3, 1), (2, 1), (1, 0)]);
    assert_eq!(changes[0].changes[0].added[0].grants, grants(&["net.host"]));
    let AppPolicyResponse::Changes { changes } = list(Some(3), 1).await else {
        panic!("no page")
    };
    assert_eq!(changes.iter().map(|c| c.revision).collect::<Vec<_>>(), [2]);

    let restore = |to_revision| AppPolicyRequest::Restore {
        base_revision: 3,
        to_revision,
        request_id: format!("to-{to_revision}"),
    };
    for never in [0, 3, 4] {
        let answer = policy_ask(&kernel, "boss", restore(never)).await;
        let refused = PolicyRefusal::NoSuchRevision(never);
        assert_eq!(answer, AppPolicyResponse::Refused(refused));
    }
    let AppPolicyResponse::Saved { policy } = policy_ask(&kernel, "boss", restore(2)).await else {
        panic!("not restored")
    };
    assert_eq!((policy.revision, policy.members.len()), (4, 0));
    assert_eq!(policy.everyone.entries.len(), 1);
}
