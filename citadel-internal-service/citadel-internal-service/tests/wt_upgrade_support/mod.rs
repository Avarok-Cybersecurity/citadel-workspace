//! For the WebTransport upgrade tests: a server that echoes what a session sends it, reached
//! over its WebSocket and over a real WebTransport edge (the SDK's `WebEdge`, relaying each
//! session's bytes to the server's WebSocket as a relay's edge does); an echo endpoint to
//! measure the edge by; a UDP relay in front of both that counts what it carries and can be
//! slowed; and an agent with `WebTransportUpgrade::Upgrade`.
//!
//! Test doubles, and why: the workspace server's answer naming the edge is the echo of the
//! agent's question (`EchoedRoute`): the server kernel here is not the workspace server, and
//! the route it would choose is what the test names. Everything else is the real thing.

mod net;

pub use net::Shared;

use crate::support::{open, register, temp_store, username};
use citadel_internal_service::kernel::web_transport::probe_native::NativeProber;
use citadel_internal_service::kernel::web_transport::{
    RouteSignal, UpgradePolicy, WebTransportRoute, WebTransportRouteCodec, WebTransportUpgrade,
};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_connector::connector::WrappedSink;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

pub type Stream = crate::support::Stream;

/// Test values: samples every 300 ms so a test sees several in seconds; a move after two good
/// ones and home after two degraded ones; and a hold-down longer than any test, so a session
/// that went home stays there. The bars are the shipped ones.
pub const POLICY: UpgradePolicy = UpgradePolicy {
    upgrade_after: 2,
    fallback_after: 2,
    hold_down: Duration::from_secs(600),
    sample_every: Duration::from_millis(300),
    probe_timeout: Duration::from_secs(2),
    ..citadel_internal_service::kernel::web_transport::AGENT_UPGRADE_POLICY
};

const QUESTION: &[u8] = b"wt-route?";

/// The route the test's edge is, given as the answer to the agent's question, which the echo
/// server sends straight back.
struct EchoedRoute(WebTransportRoute);

impl WebTransportRouteCodec for EchoedRoute {
    fn route_query(&self, tag: u64) -> Result<Vec<u8>, String> {
        Ok([QUESTION, &tag.to_be_bytes()].concat())
    }

    fn classify(&self, frame: &[u8]) -> RouteSignal {
        match frame.strip_prefix(QUESTION).map(<[u8; 8]>::try_from) {
            Some(Ok(tag)) => RouteSignal::Answer {
                tag: u64::from_be_bytes(tag),
                route: Some(Box::new(self.0.clone())),
                reason: None,
            },
            _ => RouteSignal::Unrelated,
        }
    }
}

/// The echo server, its edge, and the relays in front of the edge and its probe.
pub struct World {
    pub websocket: SocketAddr,
    pub shared: Arc<Shared>,
    pub route: WebTransportRoute,
}

/// Starts the world; with `announced`, the agent's client reads the server's version as that.
pub async fn world(announced: Option<(u8, u8, u8)>) -> Result<World, Box<dyn Error>> {
    let kernel = ClientConnectListenerKernel::<_, _, StackedRatchet>::new(
        |conn: CitadelClientServerConnection<StackedRatchet>| async move {
            let (mut sink, mut stream) = conn.split();
            while let Some(frame) = stream.next().await {
                sink.send(frame).await?;
            }
            Ok(())
        },
    );
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    listener.set_nonblocking(true)?;
    let websocket = listener.local_addr()?;
    let (server, _tcp) = common::server_test_node_skip_cert_verification(kernel, |builder| {
        let _ = builder.with_bound_websocket_listener(listener);
    });
    drop(tokio::spawn(server));
    if let Some(version) = announced {
        citadel_proto::test_hooks::server_announces(websocket, version);
    }
    let (shared, route) = net::edge_before(websocket).await?;
    Ok(World {
        websocket,
        shared,
        route,
    })
}

impl World {
    /// The WebSocket URL the session signs in by.
    pub fn endpoint(&self) -> String {
        format!("ws://127.0.0.1:{}/acme", self.websocket.port())
    }
}

/// An agent upgrading onto `world`'s edge, with a window signed in to a fresh account.
pub async fn agent_signed_in(
    world: &World,
) -> Result<(WrappedSink<TcpIOInterface>, Stream, u64), Box<dyn Error>> {
    let store = temp_store();
    let bind: SocketAddr = format!("127.0.0.1:{}", common::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        SERVER_RECONNECT,
        common::test_transfers(),
        common::test_launcher(),
        common::TEST_SERVER_CERTIFICATE,
        common::test_tenant_hosts(),
    )
    .await?
    .with_web_transport(
        WebTransportUpgrade::Upgrade(POLICY),
        Arc::new(EchoedRoute(world.route.clone())),
        Arc::new(NativeProber),
    );
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    let mut builder = NodeBuilder::<StackedRatchet>::default();
    let node = common::test_stun_servers()
        .apply(&mut builder)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_backend(backend)
        .with_node_type(NodeType::Peer)
        .as_test_agent(&kernel)
        .build(kernel)?;
    drop(tokio::spawn(node));
    tokio::time::sleep(Duration::from_millis(500)).await;
    let (mut sink, mut stream) = open(bind).await?;
    let cid = register(&mut sink, &mut stream, &world.endpoint(), &username()).await??;
    Ok((sink, stream, cid))
}

/// Sends `count` messages named `{tag}{i}` to the server, `every` apart, while reading the
/// echoes, and checks every one came back exactly once.
pub async fn echoed_each_once(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut Stream,
    cid: u64,
    (tag, count, every): (&str, usize, Duration),
) -> Result<(), Box<dyn Error>> {
    let sent: Vec<Vec<u8>> = (0..count)
        .map(|i| format!("{tag}{i}").into_bytes())
        .collect();
    let mut heard = Vec::with_capacity(count);
    for message in &sent {
        common::send(
            sink,
            InternalServiceRequest::Message {
                request_id: Uuid::new_v4(),
                message: message.clone(),
                cid,
                peer_cid: None,
                security_level: SecurityLevel::Standard,
            },
        )
        .await?;
        tokio::time::sleep(every).await;
        drain_echoes(stream, cid, &mut heard, Duration::ZERO).await;
    }
    while heard.len() < count {
        let before = heard.len();
        drain_echoes(stream, cid, &mut heard, Duration::from_secs(10)).await;
        if heard.len() == before {
            break;
        }
    }
    // Compared as multisets. The agent runs each request as its own task, so it does not
    // keep order across separate requests; applications get order from ILM, which numbers
    // messages before they reach the agent and delivers them by number (inbound.rs). ILM's
    // tests and the protocol's migrate tests cover order; this one covers loss and repeats.
    let mut mine: Vec<&Vec<u8>> = heard
        .iter()
        .filter(|m| m.starts_with(tag.as_bytes()))
        .collect();
    let mut expected: Vec<&Vec<u8>> = sent.iter().collect();
    mine.sort();
    expected.sort();
    assert_eq!(mine, expected, "echoes lost or repeated");
    Ok(())
}

/// Collects the echoes waiting now, or within `patience` when none is.
async fn drain_echoes(stream: &mut Stream, cid: u64, heard: &mut Vec<Vec<u8>>, patience: Duration) {
    let mut wait = patience;
    while let Ok(Some(response)) = tokio::time::timeout(wait, stream.next()).await {
        if let InternalServiceResponse::MessageNotification(m) = response {
            if m.cid == cid {
                heard.push(m.message);
            }
        }
        wait = Duration::from_millis(1);
    }
}

/// Waits until `ready` holds of the edge, checking every 100 ms for up to `within`.
pub async fn until(within: Duration, mut ready: impl FnMut() -> bool) -> bool {
    let deadline = tokio::time::Instant::now() + within;
    while tokio::time::Instant::now() < deadline {
        if ready() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    ready()
}
