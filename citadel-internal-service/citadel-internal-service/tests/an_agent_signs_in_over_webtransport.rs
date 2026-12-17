//! R6, A2: an agent built by `agent_node::configure` with WebTransport routes registers, signs
//! in and registers a peer through a server it knows only by a WebSocket URL nothing listens on.
//! Every one of those requests crossed the server's WebTransport, through the agent's own
//! request handlers; nothing in them names the route.
//!
//! Control: configure the agents with no routes, and registration fails: the WebSocket URL is
//! closed.

use crate::c2s_route_support;

use c2s_route_support::{serve, Route};
use citadel_internal_service::agent_node;
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service_test_common as common;
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use common::{
    get_free_port, register_and_connect_to_server, register_p2p, spawn_services,
    InternalServicesFutures, RegisterAndConnectItems,
};
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;

/// An agent node as the agent binary builds one, on a filesystem backend under `dir`.
async fn spawn_agent(
    routes: Option<WebTransportRoutes>,
    dir: &Path,
) -> Result<SocketAddr, Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        citadel_internal_service::SERVER_RECONNECT,
        common::test_transfers(),
        common::test_launcher(),
        common::TEST_SERVER_CERTIFICATE,
        common::test_tenant_hosts(),
    )
    .await?;
    let mut builder = NodeBuilder::default();
    let backend = BackendType::Filesystem(dir.to_string_lossy().into_owned());
    agent_node::configure(
        &mut builder,
        &kernel,
        &common::test_stun_servers(),
        DirectPathPolicy::CONSERVATIVE,
        backend,
        routes,
    )
    .await?;
    // The test server's certificates are self-signed, its WebTransport one included.
    let node = builder
        .with_insecure_skip_cert_verification()
        .build(kernel)?;
    let futures: Vec<InternalServicesFutures> = vec![Box::pin(async move {
        node.await
            .map(|_| ())
            .map_err(|err| Box::from(err) as Box<dyn Error>)
    })];
    spawn_services(futures);
    Ok(bind)
}

#[tokio::test(flavor = "multi_thread")]
async fn two_agents_register_sign_in_and_pair_over_webtransport() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = serve(EmptyKernel::<StackedRatchet>::default()).dial(Route::WebTransport);
    let run = uuid::Uuid::new_v4().to_string();
    let dirs: Vec<_> = ["a", "b"]
        .iter()
        .map(|who| std::env::temp_dir().join(format!("citadel-a2-{run}-{who}")))
        .collect();
    let mut agents = Vec::new();
    for dir in &dirs {
        agents.push(spawn_agent(server.routes(), dir).await?);
    }
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;

    let items = agents
        .iter()
        .zip(["a", "b"])
        .map(|(agent, who)| RegisterAndConnectItems {
            internal_service_addr: *agent,
            server_addr: server.endpoint().to_string(),
            full_name: format!("Agent {who}"),
            username: format!("a2.{who}.{}", &run[..8]),
            password: format!("secret-{who}-{run}").into_bytes(),
            pre_shared_key: None::<PreSharedKey>,
        })
        .collect();
    let mut connected = register_and_connect_to_server(items).await?;
    let (a, b) = connected.split_at_mut(1);
    let (to_a, from_a, cid_a) = &mut a[0];
    let (to_b, from_b, cid_b) = &mut b[0];
    let settings = SessionSecuritySettingsBuilder::default().build()?;
    register_p2p(to_a, from_a, *cid_a, to_b, from_b, *cid_b, settings, None).await?;

    // best-effort: both agents still run, and may be writing to their stores while they are
    // removed; on Windows a file one still has open keeps its directory, which is not what
    // this test is about.
    for dir in dirs {
        let _ = std::fs::remove_dir_all(dir);
    }
    Ok(())
}
