//! R6, A4: the FrameLink, mailbox and forwarder conformance suites, run against a real Citadel
//! server through a WebSocket session and through a WebTransport session, from one test body.
//!
//! A client given the WebTransport route knows the server by a WebSocket URL nothing listens
//! on, and its head start outlasts the test, so every session in that run crossed WebTransport.
//! Nothing above the C2S channel knows which route it took: the same `ChannelLink` and
//! `C2sServerPath` carry the suites either way.
//!
//! Control: point the WebTransport route at the WebSocket listener's port, and the WebTransport
//! run fails to sign in (nothing answers QUIC there), so the route is what carried it.

use crate::c2s_route_support;
use crate::mailbox_support;

use c2s_route_support::{serve, sign_in_over, PairKernel, Route};
use citadel_multipath::conformance::forwarder::{forwards_live, stores_for_offline};
use citadel_multipath::conformance::full_suite as link_suite;
use citadel_multipath::conformance::mailbox::{full_suite as mailbox_suite, Fresh};
use citadel_multipath::memory::key_of;
use citadel_multipath::server::Quota;
use mailbox_support::{
    link_of, service_on, until_offline, MailboxKernel, Run, Session, TestClock, ROOMY,
};
use std::collections::VecDeque;

/// The mailbox suite's checks, each on a fresh pair of devices.
const MAILBOX_CHECKS: usize = 5;

async fn every_suite_over(route: Route) {
    citadel_sdk::logging::setup_log();
    let run = Run::new();

    // FrameLink: two sessions the server joins end to end.
    let pairs = serve(PairKernel::default()).dial(route);
    let a = sign_in_over(&pairs, &run, "link-a", true).await;
    let b = sign_in_over(&pairs, &run, "link-b", true).await;
    let (mut link_a, mut link_b) = (link_of(a.channel), link_of(b.channel));
    link_suite(&mut link_a, &mut link_b).await;

    // Mailbox: each check on two new devices of the mailbox server.
    // Test values: the suite fills one device's box, so its cap is small.
    let quota = Quota {
        device_items: 8,
        ..ROOMY
    };
    let svc = service_on(TestClock::frozen(), quota);
    let mailboxes = serve(MailboxKernel(svc.clone())).dial(route);
    let mut held = Vec::new();
    let mut fresh = VecDeque::new();
    for n in 0..MAILBOX_CHECKS {
        let owner = sign_in_over(&mailboxes, &run, &format!("owner-{n}"), true).await;
        let Session {
            path: mut owner_path,
            device: to,
            close,
            node,
        } = owner.into_session();
        owner_path.publish(key_of(to)).await.expect("publish");
        held.push((close, node));
        let sender = sign_in_over(&mailboxes, &run, &format!("sender-{n}"), true).await;
        let sender = sender.into_session();
        held.push((sender.close, sender.node));
        fresh.push_back((sender.path, sender.device, owner_path, to));
    }
    let clock = svc.clock.clone();
    mailbox_suite(|| {
        let (sender, from, owner, to) = fresh.pop_front().expect("one pair per check");
        let clock = clock.clone();
        Fresh {
            sender,
            owner,
            from,
            to,
            advance: Box::new(move |ms| clock.advance(ms)),
            max_ttl_ms: svc.limits.max_ttl_ms,
            device_items: svc.limits.quota.device_items,
        }
    })
    .await;

    // Forwarder: live to a signed-in device, stored for one that signed out.
    let mut alice = sign_in_over(&mailboxes, &run, "fwd-alice", true)
        .await
        .into_session();
    let mut bob = sign_in_over(&mailboxes, &run, "fwd-bob", true)
        .await
        .into_session();
    bob.path.publish(key_of(bob.device)).await.expect("publish");
    forwards_live(&mut alice.path, alice.device, bob.device, &mut bob.path).await;
    let bob_device = bob.device;
    let _ = bob.close.send(());
    until_offline(&svc, bob_device).await;
    let runtime = tokio::runtime::Handle::current();
    let back = || {
        let signed = tokio::task::block_in_place(|| {
            runtime.block_on(sign_in_over(&mailboxes, &run, "fwd-bob", false))
        });
        let session = signed.into_session();
        held.push((session.close, session.node));
        session.path
    };
    stores_for_offline(&mut alice.path, alice.device, bob_device, back).await;

    let held = held.into_iter().map(|(_, node)| node);
    for node in [a.node, b.node, alice.node, bob.node]
        .into_iter()
        .chain(held)
    {
        node.kill().await;
    }
    run.end().await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_suites_hold_over_a_websocket_session() {
    every_suite_over(Route::WebSocket).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn the_suites_hold_over_a_webtransport_session() {
    every_suite_over(Route::WebTransport).await;
}
