//! Setting the rules up: once, by whoever finishes first, a repeated request being the same one.

use super::test_policy::*;
use crate::kernel::apps::test_support::{apps_keys, workspace};
use citadel_workspace_types::app_policy::SetupChoice::{ChooseForMe, LockedDown, MostApps};
use citadel_workspace_types::app_policy_answers::*;
use citadel_workspace_types::app_policy_protocol::{AppPolicyRequest, PolicyDraft};
use std::sync::Arc;
use tokio::sync::Barrier;

/// Many at once, on threads of their own, so that one is between another's read and its write.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn of_setups_at_once_exactly_one_is_saved() {
    const AT_ONCE: usize = 8;
    for _ in 0..25 {
        let kernel = workspace().await;
        let start = Arc::new(Barrier::new(AT_ONCE));
        let setups = (0..AT_ONCE).map(|n| {
            let (kernel, start) = (kernel.clone(), start.clone());
            tokio::spawn(async move {
                let request = AppPolicyRequest::CompleteSetup {
                    setup: setup_draft([MostApps, LockedDown][n % 2], false),
                    request_id: format!("setup-{n}"),
                };
                start.wait().await;
                policy_ask(&kernel, "boss", request).await
            })
        });
        let mut answers = Vec::new();
        for setup in setups.collect::<Vec<_>>() {
            answers.push(setup.await.expect("a setup"));
        }
        assert_eq!(answers.iter().filter_map(saved).collect::<Vec<_>>(), [1]);
        let backend = &kernel.domain_operations.backend_tx_manager;
        let setup = backend.app_policy().await.unwrap().unwrap().setup;
        let told = AppPolicyResponse::AlreadySetUp { setup, revision: 1 };
        let others = answers.iter().filter(|answer| **answer == told);
        assert_eq!(others.count(), AT_ONCE - 1, "the others hear who did");
    }
}

#[tokio::test]
async fn the_same_setup_sent_again_is_answered_and_not_done_again() {
    let kernel = workspace().await;
    let first = set_up(&kernel, "boss", MostApps, false).await;
    let stored = apps_keys(&kernel);
    assert_eq!(set_up(&kernel, "boss", MostApps, false).await, first);
    assert_eq!(apps_keys(&kernel), stored, "nothing was written");
    let request = AppPolicyRequest::CompleteSetup {
        setup: setup_draft(ChooseForMe, false),
        request_id: "another".into(),
    };
    let second = policy_ask(&kernel, "boss", request).await;
    assert!(matches!(second, AppPolicyResponse::AlreadySetUp { .. }));
    assert_eq!(apps_keys(&kernel), stored);
}

#[tokio::test]
async fn only_who_edits_roles_sets_up() {
    let kernel = workspace().await;
    for who in ["alice", "mgr", "inst", "nobody"] {
        let refused = set_up(&kernel, who, MostApps, false).await;
        assert_eq!(
            refused,
            AppPolicyResponse::Refused(PolicyRefusal::NotAnEditor),
            "{who}"
        );
    }
    assert_eq!(revision(&kernel).await, 0);
}

/// `PeerServe` stays off through "Keep the apps that are installed today working": an app that
/// needs it stops, and the preview and the save agree on that. One that can do without runs on.
#[tokio::test]
async fn keeping_todays_apps_never_keeps_device_to_device_serving() {
    for needs_serving in [true, false] {
        for choice in [MostApps, LockedDown, ChooseForMe] {
            let (kernel, _) = with_app(needs_serving).await;
            let request = AppPolicyRequest::Preview {
                base_revision: 0,
                draft: PolicyDraft::Setup(setup_draft(choice, true)),
            };
            let previewed = policy_ask(&kernel, "boss", request).await;
            let AppPolicyResponse::Preview { policy, effects } = previewed else {
                panic!("{previewed:?}")
            };
            assert_eq!(revision(&kernel).await, 0, "a preview saves nothing");
            let kinds: Vec<_> = effects.iter().map(|e| e.kind).collect();
            if needs_serving {
                assert_eq!(kinds, [AppEffectKind::Stops], "{choice:?}: {effects:?}");
            } else {
                assert_eq!(kinds, [AppEffectKind::Less], "{choice:?}: {effects:?}");
            }
            assert_eq!(effects[0].app_id, APP);
            assert_eq!(
                effects[0].grants,
                grants(&[PEER_SERVE])
                    .into_iter()
                    .chain(
                        (needs_serving && choice == LockedDown)
                            .then(|| grant("app:com.acme.kanban"))
                    )
                    .collect()
            );
            assert!(effects[0].includes_me && effects[0].people > 1);
            let AppPolicyResponse::Saved { policy: kept } =
                set_up(&kernel, "boss", choice, true).await
            else {
                panic!("not saved")
            };
            assert_eq!(kept.everyone.default, policy.everyone.default);
            let written = |p: &citadel_workspace_types::app_policy::AppPolicy| {
                let entries = p.everyone.entries.iter();
                entries.flat_map(|e| e.grants.clone()).collect::<Vec<_>>()
            };
            assert_eq!(
                written(&kept),
                written(&policy),
                "the preview is what is saved"
            );
            assert!(!written(&kept).contains(&grant(PEER_SERVE)));
        }
    }
}

/// Without the box, a locked workspace stops what runs today, and says so.
#[tokio::test]
async fn locking_down_without_keeping_stops_todays_apps() {
    let (kernel, _) = with_app(false).await;
    let request = AppPolicyRequest::Preview {
        base_revision: 0,
        draft: PolicyDraft::Setup(setup_draft(LockedDown, false)),
    };
    let AppPolicyResponse::Preview { effects, .. } = policy_ask(&kernel, "boss", request).await
    else {
        panic!("no preview")
    };
    assert_eq!(effects.len(), 1);
    assert_eq!(effects[0].kind, AppEffectKind::Stops);
    assert_eq!(effects[0].grants, grants(&["app:com.acme.kanban"]));
}
