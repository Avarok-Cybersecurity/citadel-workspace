//! `LiveSessionWake` through the dispatch: a wake reaches every live session of its recipient and
//! no one else's, naming the sender's account and carrying a link that opens for the recipient
//! alone. A recipient with no push device but a live session is woken there; a send that came
//! through no connection, or that the rules stop, tells no live session.

mod mailbox_support;

use citadel_multipath::server::{MailboxLimits, WakeArrived, WakeStyle};
use citadel_multipath::Cid;
use citadel_sdk::prelude::device_cert::FIRST_DEVICE;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user_and_cid;
use citadel_workspace_server_kernel::kernel::mailbox::{
    session_device, KernelMailbox, SessionMailbox,
};
use citadel_workspace_server_kernel::kernel::secure_links::quota::{FixedLinkQuota, LinkQuota};
use citadel_workspace_server_kernel::kernel::wake_notices::sender::WakeNoticeSender;
use citadel_workspace_types::secure_links::SecureLinksResponse;
use citadel_workspace_types::wake_notices::{
    WakeFrom, WakeKind, WakeNoticesRequest, WakeNoticesResponse, WakePrefs,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::GateKernel;
use common::roles_fixture::MEMBER_ROLE_ID;
use common::secure_links_test_utils::{enrol, resolve};
use common::wake_notices_test_utils::{send_to, wake, RecordingWake, TEST_WAKE_POLICY};
use common::workspace_test_utils::create_configured_test_kernel;
use common::workspace_turn_test_utils::test_server_identity;
use mailbox_support::{server_identity, Recording, QUOTA};
use std::sync::Arc;
use std::time::Duration;

/// Test values; a certified key is about 9 KB.
const LIMITS: MailboxLimits = MailboxLimits {
    max_ttl_ms: 60_000,
    max_key_bytes: 16_384,
    max_take: 16,
    quota: QUOTA,
};
const ALICE: u64 = 1;
const BOB: u64 = 2;
const CAROL: u64 = 3;

struct Live {
    kernel: Arc<GateKernel>,
    mailbox: KernelMailbox,
    host: Arc<RecordingWake>,
}

/// Members alice, bob and carol; `host` lists the push devices each has.
async fn live(host: RecordingWake) -> Live {
    let host = Arc::new(host);
    let keys = mailbox_support::identities::published_for(&[ALICE, BOB, CAROL]);
    let mailbox = KernelMailbox::new(
        Arc::new(Recording::new(QUOTA)),
        LIMITS,
        keys,
        server_identity(),
    );
    let (sender, kernels) = (host.clone(), mailbox.clone());
    let kernel = create_configured_test_kernel(move |kernel| {
        kernel.set_server_identity(Some(Arc::new(test_server_identity())));
        kernel.set_wake_policy(TEST_WAKE_POLICY);
        kernel.set_wake_sender(Some(sender as Arc<dyn WakeNoticeSender>));
        kernel.set_link_quota_source(Some(Arc::new(FixedLinkQuota(LinkQuota::counts(5, 0)))));
        kernel.set_mailbox(kernels);
    })
    .await;
    for id in ["alice", "bob", "carol"] {
        enrol(&kernel, id, MEMBER_ROLE_ID).await;
    }
    Live {
        kernel,
        mailbox,
        host,
    }
}

fn session(live: &Live, user: &str, cid: u64, device: [u8; 16]) -> Option<SessionMailbox> {
    Some(live.mailbox.open(user, session_device(cid, device)))
}

/// `request` from alice, asked through her connection on `ALICE`.
async fn from_alice(kernel: &GateKernel, request: WakeNoticesRequest) -> WakeNoticesResponse {
    let request = WorkspaceProtocolRequest::WakeNotices(request);
    match process_command_with_user_and_cid(kernel, &request, "alice", Some(ALICE))
        .await
        .expect("answered")
    {
        WorkspaceProtocolResponse::WakeNotices(answer) => answer,
        other => panic!("not a WakeNotices answer: {other:?}"),
    }
}

/// The next wake the session is told, if one comes soon.
async fn told(session: &mut Option<SessionMailbox>) -> Option<WakeArrived> {
    let next = SessionMailbox::next_forwarded(session);
    let frame = tokio::time::timeout(Duration::from_millis(200), next).await;
    let frame = frame.ok()?.expect("the queue is open");
    Some(WakeArrived::decode(&frame)?.expect("a readable wake"))
}

/// Control: drop the `tell` call in `wake_notices_deliver::deliver` → bob's sessions hear nothing.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn every_live_session_of_the_recipient_and_no_other_is_told() {
    let live = live(RecordingWake::default().with_devices("bob", &["b-phone"])).await;
    let mut laptop = session(&live, "bob", BOB, FIRST_DEVICE);
    let mut desktop = session(&live, "bob", BOB, [9; 16]);
    let mut carol = session(&live, "carol", CAROL, FIRST_DEVICE);
    let request = send_to("bob", WakeKind::Persistent);
    assert_eq!(
        from_alice(&live.kernel, request).await,
        WakeNoticesResponse::Sent
    );
    assert_eq!(live.host.delivered_count(), 1, "the push went too");
    let alice = &live.kernel.domain_operations.backend_tx_manager;
    let alice = alice.get_user("alice").await.unwrap().unwrap();
    let on_laptop = told(&mut laptop).await.expect("the laptop is told");
    assert_eq!(told(&mut desktop).await, Some(on_laptop.clone()));
    assert_eq!(told(&mut carol).await, None, "not carol's");
    assert_eq!(
        (on_laptop.sender, on_laptop.sender_name.as_str()),
        (Cid(ALICE), alice.name.as_str())
    );
    assert_eq!(on_laptop.style, WakeStyle::Persistent);
    let token = on_laptop.token.as_str();
    let opened = SecureLinksResponse::Resolved {
        target: "/messages".to_string(),
    };
    assert_eq!(resolve(&live.kernel, "bob", token).await, opened);
    let refused = SecureLinksResponse::LinkUnavailable;
    assert_eq!(resolve(&live.kernel, "carol", token).await, refused);
}

/// Control: answer `NotDelivered` whenever the host lists no device → bob is not woken.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_recipient_with_no_push_device_is_woken_where_signed_in() {
    let live = live(RecordingWake::default()).await;
    let mut laptop = session(&live, "bob", BOB, FIRST_DEVICE);
    let request = send_to("bob", WakeKind::Call);
    assert_eq!(
        from_alice(&live.kernel, request).await,
        WakeNoticesResponse::Sent
    );
    assert_eq!(live.host.delivered_count(), 0, "no push device");
    let wake = told(&mut laptop).await.expect("told");
    assert_eq!(wake.style, WakeStyle::Call);
    // carol has neither: the one answer for everything not delivered.
    assert_eq!(
        from_alice(&live.kernel, send_to("carol", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_send_through_no_connection_or_a_muted_one_tells_no_session() {
    let live = live(RecordingWake::default()).await;
    let mut laptop = session(&live, "bob", BOB, FIRST_DEVICE);
    assert_eq!(
        wake(&live.kernel, "alice", send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
    assert_eq!(told(&mut laptop).await, None, "no account to name");
    let muted = WakePrefs {
        wake_from: WakeFrom::Workspace,
        muted: vec!["alice".into()],
        allowed: vec![],
    };
    let set = WakeNoticesRequest::SetPrefs { prefs: muted };
    assert_eq!(
        wake(&live.kernel, "bob", set).await,
        WakeNoticesResponse::PrefsSaved
    );
    assert_eq!(
        from_alice(&live.kernel, send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
    assert_eq!(told(&mut laptop).await, None, "muted");
}

/// A session that ended is not told, and its account no longer counts as signed in.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_session_that_ended_is_not_told() {
    let live = live(RecordingWake::default()).await;
    drop(session(&live, "bob", BOB, FIRST_DEVICE));
    assert_eq!(
        from_alice(&live.kernel, send_to("bob", WakeKind::Basic)).await,
        WakeNoticesResponse::NotDelivered
    );
}
