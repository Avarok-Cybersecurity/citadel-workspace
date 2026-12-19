//! For the WebTransport Migrate tests: an echo server with a WebSocket listener and a WebTransport
//! listener, the latter behind a UDP relay that counts what crosses it, and a managed client that
//! signs in by the server's WebSocket URL, as the agent does. The session starts on the
//! WebSocket; a migrate moves it onto one stream of a WebTransport session, and back.

use super::PATIENCE;
use crate::common::{NodeState, ReconnectionTestKernel};
use citadel_io::tokio::{self, net::UdpSocket};
use citadel_io::{WebSocketEndpoint, WebTransportEndpoint};
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::{
    localhost_link_policy, managed, server_test_node_with_websocket, ManualClock,
};
use futures::StreamExt;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

/// Test values: a keep-alive well inside the idle timeout.
pub const TIMINGS: WebTransportTimings = WebTransportTimings {
    keep_alive: Duration::from_secs(1),
    max_idle: Duration::from_secs(10),
};

pub struct WtRig {
    /// The server's WebSocket, which the session signs in over.
    pub ws: SocketAddr,
    /// The relay in front of the server's WebTransport.
    pub wt: SocketAddr,
    /// The SHA-256 of the server's WebTransport certificate.
    pub hash: [u8; 32],
    relayed: Arc<AtomicU64>,
}

impl WtRig {
    /// The server's WebTransport, through the relay, its certificate pinned to `hashes`.
    pub fn path(&self, hashes: Vec<[u8; 32]>) -> MigratePath {
        path_to(self.wt, hashes)
    }

    /// Datagrams the relay has carried, both ways.
    pub fn relayed(&self) -> u64 {
        self.relayed.load(Ordering::SeqCst)
    }
}

/// One stream of a WebTransport session at `to`, its certificate pinned to `hashes`.
pub fn path_to(to: SocketAddr, hashes: Vec<[u8; 32]>) -> MigratePath {
    let endpoint = WebTransportEndpoint::parse(&format!("https://{to}/acme")).unwrap();
    MigratePath::WebTransport(WebTransportPath {
        endpoint,
        trust: WebTransportPathTrust::CertificateHashes(hashes),
        timings: TIMINGS,
    })
}

/// Runs `body` with a session signed in over the server's WebSocket URL. With `announced`, the
/// client reads the server's protocol version as that (`test_hooks::server_announces`).
pub async fn run<F, Fut>(announced: Option<(u8, u8, u8)>, body: F)
where
    F: FnOnce(CitadelClientServerConnection<StackedRatchet>, WtRig) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
{
    citadel_logging::setup_log();
    let identity = wtransport::Identity::self_signed(["127.0.0.1"]).unwrap();
    let certificate = &identity.certificate_chain().as_slice()[0];
    let hash = *certificate.hash().as_ref();
    let wt_server = SocketAddr::from(([127, 0, 0, 1], free_udp_port()));
    let listen = WebTransportListen {
        addr: wt_server,
        certificate_chain_der: vec![certificate.der().to_vec()],
        private_key_pkcs8_der: identity.private_key().secret_der().to_vec(),
        timings: TIMINGS,
    };
    let echo = citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel::<
        _,
        _,
        StackedRatchet,
    >::new(|mut connection| async move {
        let (mut tx, mut rx) = connection.take_channel().unwrap().split();
        while let Some(msg) = rx.next().await {
            tx.send(msg).await?;
        }
        Ok(())
    });
    let server_clock = ManualClock::new();
    let ((server, _tcp), ws) = server_test_node_with_websocket(echo, |builder| {
        let _ = builder
            .with_link_manager(managed(server_clock))
            .with_backend(BackendType::InMemory)
            .with_webtransport_listener(listen);
    });
    if let Some(version) = announced {
        citadel_proto::test_hooks::server_announces(ws, version);
    }
    let relayed = Arc::new(AtomicU64::new(0));
    let wt = relay(wt_server, relayed.clone()).await;
    let rig = WtRig {
        ws,
        wt,
        hash,
        relayed,
    };
    let endpoint = WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{}/acme", ws.port())).unwrap();
    let username = format!("wtm_{}", &Uuid::new_v4().to_string()[..8]);
    let kernel = ReconnectionTestKernel::new(
        Arc::new(NodeState::default()),
        move |remote: NodeRemote<StackedRatchet>, _| async move {
            let password = "password123";
            let verification = CertVerification::SelfSignedAccepted;
            let settings = citadel_sdk::prelude::default_session_security_settings();
            let reg = (
                username.as_str(),
                username.as_str(),
                password,
                settings,
                None,
            );
            remote
                .register_to_endpoint(endpoint, reg.0, reg.1, reg.2, reg.3, reg.4, verification)
                .await?;
            let auth = AuthenticationRequest::credentialed(username.clone(), password);
            let conn = remote.connect_with_defaults(auth, verification).await?;
            body(conn, rig).await
        },
    );
    let links = ManagedLinks::new(ManualClock::new(), localhost_link_policy()).unwrap();
    let client = citadel_sdk::test_common::node_builder()
        .with_link_manager(LinkManagerMode::Managed(links))
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_backend(BackendType::InMemory)
        .build(kernel)
        .unwrap();
    let task = async move {
        tokio::select! {
            res = server => panic!("the server ended first: {:?}", res.map(|_| ())),
            res = client => res.map(|_| ()),
        }
    };
    let result = citadel_io::time::runnable_timeout(PATIENCE * 5, task)
        .await
        .expect("the test timed out");
    assert!(result.is_ok(), "{result:?}");
}

pub fn free_udp_port() -> u16 {
    let socket = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    socket.local_addr().unwrap().port()
}

/// A UDP relay to `to`, counting each datagram it carries; the client is whoever sent last.
async fn relay(to: SocketAddr, relayed: Arc<AtomicU64>) -> SocketAddr {
    let front = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
    let back = Arc::new(UdpSocket::bind("127.0.0.1:0").await.unwrap());
    back.connect(to).await.unwrap();
    let addr = front.local_addr().unwrap();
    let client = Arc::new(Mutex::new(None::<SocketAddr>));
    let (up_front, up_back, up_client, up_count) =
        (front.clone(), back.clone(), client.clone(), relayed.clone());
    drop(tokio::spawn(async move {
        let mut buf = vec![0u8; 65536];
        while let Ok((n, from)) = up_front.recv_from(&mut buf).await {
            *up_client.lock().unwrap() = Some(from);
            up_count.fetch_add(1, Ordering::SeqCst);
            let _ = up_back.send(&buf[..n]).await;
        }
    }));
    drop(tokio::spawn(async move {
        let mut buf = vec![0u8; 65536];
        while let Ok(n) = back.recv(&mut buf).await {
            let to = *client.lock().unwrap();
            if let Some(to) = to {
                relayed.fetch_add(1, Ordering::SeqCst);
                let _ = front.send_to(&buf[..n], to).await;
            }
        }
    }));
    addr
}
