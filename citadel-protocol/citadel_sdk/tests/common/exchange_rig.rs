//! For the tests of a key exchange whose stage gets no answer, or a late one: a server, a
//! dialler that reaches it directly and a responder behind a [`KillableProxy`], whose frames
//! from the server the test can lose or hold.

use crate::common::link_kill::KillableProxy;
use crate::group::{Events, GroupTestKernel};
use citadel_io::tokio;
use citadel_proto::constants::{LATER_EXCHANGE_ROUTES_KEPT_SINCE, PQ_TRANSPORT_SINCE};
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::{server_test_node, TestBarrier};
use futures::future::BoxFuture;
use std::net::SocketAddr;
use std::time::Duration;

pub type Done = BoxFuture<'static, Result<(), NetworkError>>;

/// Runs `dialler` (given its events, the server's address, its name and the peer's) and
/// `responder` (given its events, its proxy, its name and the peer's) to their ends. Both read
/// the server as the release from which an end refuses an ended exchange to its peer.
pub async fn run(
    dialler: impl FnOnce(NodeRemote<StackedRatchet>, Events, SocketAddr, String, String) -> Done
        + Send
        + Sync
        + 'static,
    responder: impl FnOnce(NodeRemote<StackedRatchet>, Events, KillableProxy, String, String) -> Done
        + Send
        + Sync
        + 'static,
) {
    let current = LATER_EXCHANGE_ROUTES_KEPT_SINCE;
    run_reading_the_server_as(None, (current, current), dialler, responder).await
}

/// As [`run`], with both ends reading the server as the oldest release a node takes part with.
pub async fn run_with_an_earlier_server(
    dialler: impl FnOnce(NodeRemote<StackedRatchet>, Events, SocketAddr, String, String) -> Done
        + Send
        + Sync
        + 'static,
    responder: impl FnOnce(NodeRemote<StackedRatchet>, Events, KillableProxy, String, String) -> Done
        + Send
        + Sync
        + 'static,
) {
    run_reading_the_server_as(
        None,
        (PQ_TRANSPORT_SINCE, PQ_TRANSPORT_SINCE),
        dialler,
        responder,
    )
    .await
}

/// As [`run`], with a responder that refuses no ended exchange, as an end from an earlier
/// release: it alone reads the server as the oldest release a node takes part with.
pub async fn run_with_a_responder_that_refuses_nothing(
    dialler: impl FnOnce(NodeRemote<StackedRatchet>, Events, SocketAddr, String, String) -> Done
        + Send
        + Sync
        + 'static,
    responder: impl FnOnce(NodeRemote<StackedRatchet>, Events, KillableProxy, String, String) -> Done
        + Send
        + Sync
        + 'static,
) {
    let current = LATER_EXCHANGE_ROUTES_KEPT_SINCE;
    run_reading_the_server_as(None, (current, PQ_TRANSPORT_SINCE), dialler, responder).await
}

/// As [`run`], with a dialler that refuses no ended exchange, as an end from an earlier release.
pub async fn run_with_a_dialler_that_refuses_nothing(
    dialler: impl FnOnce(NodeRemote<StackedRatchet>, Events, SocketAddr, String, String) -> Done
        + Send
        + Sync
        + 'static,
    responder: impl FnOnce(NodeRemote<StackedRatchet>, Events, KillableProxy, String, String) -> Done
        + Send
        + Sync
        + 'static,
) {
    let current = LATER_EXCHANGE_ROUTES_KEPT_SINCE;
    run_reading_the_server_as(None, (PQ_TRANSPORT_SINCE, current), dialler, responder).await
}

/// As [`run_with_an_earlier_server`], where neither end refuses an ended exchange, with a server
/// that ends one whose next stage it did not relay within `limit`.
pub async fn run_with_a_server_that_ends_exchanges(
    limit: Duration,
    dialler: impl FnOnce(NodeRemote<StackedRatchet>, Events, SocketAddr, String, String) -> Done
        + Send
        + Sync
        + 'static,
    responder: impl FnOnce(NodeRemote<StackedRatchet>, Events, KillableProxy, String, String) -> Done
        + Send
        + Sync
        + 'static,
) {
    let earlier = (PQ_TRANSPORT_SINCE, PQ_TRANSPORT_SINCE);
    run_reading_the_server_as(Some(limit), earlier, dialler, responder).await
}

async fn run_reading_the_server_as(
    server_limit: Option<Duration>,
    (dialler_reads, responder_reads): ((u8, u8, u8), (u8, u8, u8)),
    dialler: impl FnOnce(NodeRemote<StackedRatchet>, Events, SocketAddr, String, String) -> Done
        + Send
        + Sync
        + 'static,
    responder: impl FnOnce(NodeRemote<StackedRatchet>, Events, KillableProxy, String, String) -> Done
        + Send
        + Sync
        + 'static,
) {
    citadel_logging::setup_log();
    TestBarrier::setup(2);
    let (server, addr) = server_test_node(EmptyKernel::<StackedRatchet>::default(), |builder| {
        let _ = builder.with_server_misc_settings(ServerMiscSettings {
            unanswered_exchanges: server_limit,
            ..Default::default()
        });
    });
    let proxy = KillableProxy::start(addr).await;
    citadel_proto::test_hooks::server_announces(addr, dialler_reads);
    citadel_proto::test_hooks::server_announces(proxy.addr, responder_reads);
    let tag = uuid::Uuid::new_v4().to_string()[..8].to_string();
    let (a, b) = (format!("a_{tag}"), format!("b_{tag}"));
    let builder = || {
        let mut builder = citadel_sdk::test_common::node_builder();
        let _ = builder
            .with_link_manager(LinkManagerMode::Legacy)
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level());
        builder
    };
    let (me, peer) = (a.clone(), b.clone());
    let dialling = builder()
        .build(GroupTestKernel::new(move |remote, events| {
            dialler(remote, events, addr, me, peer)
        }))
        .unwrap();
    let responding = builder()
        .build(GroupTestKernel::new(move |remote, events| {
            responder(remote, events, proxy, b, a)
        }))
        .unwrap();
    let clients = futures::future::try_join(dialling, responding);
    let outcome = citadel_io::time::runnable_timeout(Duration::from_secs(150), async move {
        tokio::select! {
            res = server => Err(NetworkError::msg(format!("server ended: {:?}", res.map(|_| ())))),
            res = clients => res.map(|_| ()),
        }
    })
    .await
    .expect("test timed out");
    outcome.expect("both ends finish");
}
