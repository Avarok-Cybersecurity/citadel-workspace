//! A wake notice's link (docs/plans/wake-notifications-flow-and-tests.md §1, tests T2 and T4)
//! opens its item for its one recipient, on every device the notice reached, until it expires;
//! for anyone else, and for a token that is not exactly its own, the answer is the single
//! `LinkUnavailable` every secure link gives. It is the kernel's, not its sender's: it appears
//! in nobody's list and draws on nobody's limit.
//!
//! Minted as the kernel will for an admitted notice, opened through `process_command_with_user`,
//! the dispatch every client request takes.

use citadel_workspace_server_kernel::kernel::secure_links::quota::{FixedLinkQuota, LinkQuota};
use citadel_workspace_server_kernel::kernel::wake_links::config::WakeLinkPolicy;
use citadel_workspace_server_kernel::kernel::wake_links::mint::mint_wake_link;
use citadel_workspace_types::secure_links::{SecureLinksRequest, SecureLinksResponse};
use common::member_test_utils::GateKernel;
use common::roles_fixture::{BANNED, MEMBER_ROLE_ID};
use common::secure_links_test_utils::{
    create, enrol, expires, links, members, now_ms, opened, resolve, try_create, HOUR_MS,
};
use common::workspace_test_utils::create_configured_test_kernel;
use std::sync::Arc;

const TARGET: &str = "/messages";
const DAY_MS: u64 = 24 * HOUR_MS;

/// A kernel whose members may each hold one link of their own, no pool, and whose wake links
/// live a day: alice, bob and carol are members, "barred" is banned.
async fn kernel() -> Arc<GateKernel> {
    let kernel = create_configured_test_kernel(|kernel| {
        kernel.set_link_quota_source(Some(Arc::new(FixedLinkQuota(LinkQuota::counts(1, 0)))));
        kernel.set_wake_link_policy(WakeLinkPolicy {
            link_ttl_ms: DAY_MS,
        });
    })
    .await;
    for (id, role) in [
        ("alice", MEMBER_ROLE_ID),
        ("bob", MEMBER_ROLE_ID),
        ("carol", MEMBER_ROLE_ID),
        ("barred", BANNED),
    ] {
        enrol(&kernel, id, role).await;
    }
    kernel
}

async fn wake(kernel: &GateKernel, recipient: &str, minted_at: u64) -> String {
    mint_wake_link(kernel, "alice", recipient, TARGET, minted_at)
        .await
        .expect("a wake link")
        .token
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_recipient_opens_it_on_every_device_and_nobody_else_does() {
    let kernel = kernel().await;
    let token = wake(&kernel, "bob", now_ms()).await;
    // Two of bob's devices, each opening the notice it got: neither spends it for the other.
    for device in 1..=2 {
        let answer = resolve(&kernel, "bob", &token).await;
        assert!(opened(&answer, TARGET), "bob's device {device}: {answer:?}");
    }
    for visitor in ["alice", "carol", "barred", "stranger"] {
        assert_eq!(
            resolve(&kernel, visitor, &token).await,
            SecureLinksResponse::LinkUnavailable,
            "{visitor}"
        );
    }
    assert!(
        opened(&resolve(&kernel, "bob", &token).await, TARGET),
        "refusals burn nothing"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_token_not_exactly_its_own_is_unavailable() {
    let kernel = kernel().await;
    let bobs = wake(&kernel, "bob", now_ms()).await;
    let carols = wake(&kernel, "carol", now_ms()).await;
    // Carol's notice's token, put in bob's: it is carol's link, so bob is refused.
    assert_eq!(
        resolve(&kernel, "bob", &carols).await,
        SecureLinksResponse::LinkUnavailable
    );
    // Bob's token, one character changed: no link has that digest.
    let last = bobs.chars().last().expect("a token");
    let edited = format!(
        "{}{}",
        &bobs[..bobs.len() - 1],
        if last == 'A' { 'B' } else { 'A' }
    );
    assert_eq!(
        resolve(&kernel, "bob", &edited).await,
        SecureLinksResponse::LinkUnavailable
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_expired_wake_link_is_unavailable_to_its_recipient_too() {
    let kernel = kernel().await;
    let token = wake(&kernel, "bob", now_ms() - DAY_MS - 1).await;
    assert_eq!(
        resolve(&kernel, "bob", &token).await,
        SecureLinksResponse::LinkUnavailable
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn its_sender_neither_lists_it_nor_pays_for_it() {
    let kernel = kernel().await;
    for _ in 0..3 {
        wake(&kernel, "bob", now_ms()).await;
    }
    match links(&kernel, "alice", SecureLinksRequest::List).await {
        Ok(SecureLinksResponse::Links { links, live, .. }) => {
            assert!(links.is_empty(), "{links:?}");
            assert_eq!(live, 0);
        }
        other => panic!("{other:?}"),
    }
    // Alice's one link of her own is still hers to make, and a second is still refused.
    create(
        &kernel,
        "alice",
        TARGET,
        members(&["bob"]),
        expires(HOUR_MS),
    )
    .await;
    assert!(matches!(
        try_create(
            &kernel,
            "alice",
            TARGET,
            members(&["bob"]),
            expires(HOUR_MS)
        )
        .await,
        Ok(SecureLinksResponse::LimitReached { .. })
    ));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_target_outside_the_app_is_never_linked() {
    let kernel = kernel().await;
    for target in ["//evil.example/x", "https://evil.example/", "/connect"] {
        assert!(
            mint_wake_link(&kernel, "alice", "bob", target, now_ms())
                .await
                .is_err(),
            "{target}"
        );
    }
}
