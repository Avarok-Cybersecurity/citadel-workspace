//! T1 through the dispatch (docs/plans/wake-notifications-flow-and-tests.md §6, owner decision
//! W7): a member wakes another's devices, each with a notice signed for that device alone, whose
//! link opens the target for the recipient; anyone without `SendWakeNotice` is refused; a
//! recipient who does not take notices from the sender, or has no device, is the same
//! `NotDelivered`; and the limits hold.

use citadel_workspace_server_kernel::kernel::wake_notices::notice::{
    notice_kind, Notice, NoticeBody,
};
use citadel_workspace_types::roles::GUEST_ROLE_ID;
use citadel_workspace_types::secure_links::SecureLinksResponse;
use citadel_workspace_types::wake_notices::{
    WakeFrom, WakeKind, WakeNoticesRequest, WakeNoticesResponse, WakePrefs,
};
use common::roles_fixture::MEMBER_ROLE_ID;
use common::secure_links_test_utils::{enrol, now_ms, resolve};
use common::wake_notices_test_utils::{send_to, wake, wake_kernel, RecordingWake};
use common::workspace_turn_test_utils::test_server_identity;
use std::sync::Arc;

async fn members(host: &Arc<RecordingWake>) -> Arc<common::member_test_utils::GateKernel> {
    let kernel = wake_kernel(Some(host.clone())).await;
    for (id, role) in [
        ("alice", MEMBER_ROLE_ID),
        ("bob", MEMBER_ROLE_ID),
        ("carol", MEMBER_ROLE_ID),
        ("gina", GUEST_ROLE_ID),
    ] {
        enrol(&kernel, id, role).await;
    }
    kernel
}

fn host() -> Arc<RecordingWake> {
    Arc::new(RecordingWake::default().with_devices("bob", &["b-phone", "b-laptop"]))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn each_device_gets_a_notice_signed_for_it_whose_link_opens_for_the_recipient() {
    let host = host();
    let kernel = members(&host).await;
    assert_eq!(
        wake(&kernel, "alice", send_to("bob", WakeKind::Call)).await,
        WakeNoticesResponse::Sent
    );
    let delivered = host.delivered.lock().expect("unpoisoned").clone();
    let [(user, kind, notices)] = &delivered[..] else {
        panic!("one delivery: {delivered:?}");
    };
    assert_eq!((user.as_str(), *kind), ("bob", WakeKind::Call));
    let vk = test_server_identity().wake_key().verifying_key();
    let alice = kernel
        .domain_operations
        .backend_tx_manager
        .get_user("alice")
        .await
        .unwrap()
        .unwrap();
    for device in ["b-phone", "b-laptop"] {
        let sent = notices
            .iter()
            .find(|n| n.device_id == device)
            .expect("one per device");
        let notice =
            Notice::open(&sent.notice, &vk, device, now_ms()).expect("opens on its device");
        let NoticeBody::Wake {
            kind,
            sender,
            sender_name,
            token,
            ..
        } = &notice.body
        else {
            panic!("a member's notice is a wake: {:?}", notice.body)
        };
        assert_eq!(
            (
                notice.account.as_str(),
                sender.as_str(),
                sender_name.as_str(),
                *kind
            ),
            (
                "bob",
                "alice",
                alice.name.as_str(),
                notice_kind(WakeKind::Call)
            )
        );
        assert_eq!(notice.server, "acme.example");
        let other = if device == "b-phone" {
            "b-laptop"
        } else {
            "b-phone"
        };
        assert!(
            Notice::open(&sent.notice, &vk, other, now_ms()).is_err(),
            "not on {other}"
        );
        assert_eq!(
            resolve(&kernel, "bob", token).await,
            SecureLinksResponse::Resolved {
                target: "/messages".to_string()
            }
        );
        assert_eq!(
            resolve(&kernel, "carol", token).await,
            SecureLinksResponse::LinkUnavailable
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_guest_or_a_bad_target_is_refused_and_nothing_is_sent_or_counted() {
    let host = host();
    let kernel = members(&host).await;
    assert!(matches!(
        wake(&kernel, "gina", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::Refused { .. }
    ));
    let off_app = WakeNoticesRequest::Send {
        to: "bob".into(),
        kind: WakeKind::Basic,
        target: "//evil.example".into(),
    };
    for _ in 0..3 {
        assert!(matches!(
            wake(&kernel, "alice", off_app.clone()).await,
            WakeNoticesResponse::Refused { .. }
        ));
    }
    assert_eq!(host.delivered_count(), 0);
    // None of those was counted: alice's whole burst is still there.
    for _ in 0..2 {
        assert_eq!(
            wake(&kernel, "alice", send_to("bob", WakeKind::Basic)).await,
            WakeNoticesResponse::Sent
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn muted_nobody_and_no_device_are_one_answer_and_still_count() {
    let host = host();
    let kernel = members(&host).await;
    let muted = WakePrefs {
        wake_from: WakeFrom::Workspace,
        muted: vec!["alice".into()],
        allowed: vec![],
    };
    assert_eq!(
        wake(
            &kernel,
            "bob",
            WakeNoticesRequest::SetPrefs { prefs: muted }
        )
        .await,
        WakeNoticesResponse::PrefsSaved
    );
    assert_eq!(
        wake(&kernel, "alice", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
    // carol takes notices and has no device: the same answer.
    assert_eq!(
        wake(&kernel, "alice", send_to("carol", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
    assert_eq!(host.delivered_count(), 0);
    // The muted send was counted against the pair as a delivered one is.
    assert_eq!(
        wake(&kernel, "alice", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
    assert!(matches!(
        wake(&kernel, "alice", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::RateLimited { .. }
    ));
    // Another sender is not muted.
    assert_eq!(
        wake(&kernel, "carol", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::Sent
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_reads_the_owners_default_and_stores_only_a_well_formed_rule() {
    let host = host();
    let kernel = members(&host).await;
    let WakeNoticesResponse::Prefs { prefs } =
        wake(&kernel, "bob", WakeNoticesRequest::GetPrefs).await
    else {
        panic!("prefs");
    };
    assert_eq!(
        (prefs.wake_from, prefs.muted.len(), prefs.allowed.len()),
        (WakeFrom::Workspace, 0, 0)
    );
    let bad = WakePrefs {
        wake_from: WakeFrom::AllowedOnly,
        muted: vec![],
        allowed: vec!["a\nb".into()],
    };
    assert!(matches!(
        wake(&kernel, "bob", WakeNoticesRequest::SetPrefs { prefs: bad }).await,
        WakeNoticesResponse::Refused { .. }
    ));
    let nobody = WakePrefs {
        wake_from: WakeFrom::Nobody,
        muted: vec![],
        allowed: vec!["alice".into()],
    };
    wake(
        &kernel,
        "bob",
        WakeNoticesRequest::SetPrefs {
            prefs: nobody.clone(),
        },
    )
    .await;
    assert_eq!(
        wake(&kernel, "bob", WakeNoticesRequest::GetPrefs).await,
        WakeNoticesResponse::Prefs { prefs: nobody }
    );
    assert_eq!(
        wake(&kernel, "alice", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_that_delivers_none_refuses_and_counts_nothing() {
    let kernel = wake_kernel(None).await;
    enrol(&kernel, "alice", MEMBER_ROLE_ID).await;
    enrol(&kernel, "bob", MEMBER_ROLE_ID).await;
    assert!(matches!(
        wake(&kernel, "alice", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::Refused { .. }
    ));
}
