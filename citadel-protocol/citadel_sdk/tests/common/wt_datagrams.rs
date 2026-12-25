//! For the WebTransport datagram tests: a server whose sessions echo every datagram of their C2S
//! datagram channel and, asked on the reliable channel, say how many they received; and a client
//! that signs in with UDP over the server's WebTransport route and measures loss both ways from
//! the first datagram of the session on, with no settle.

use crate::common::{NodeState, ReconnectionTestKernel};
use citadel_io::tokio;
use citadel_io::WebSocketEndpoint;
use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::collections::BTreeSet;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

/// Test bound: how long either end waits for its datagram channel after connect.
pub const UDP_WAIT: Duration = Duration::from_secs(20);
/// Test bounds: how long a datagram's echo, or a channel's move, is awaited; how often a datagram
/// is resent meanwhile.
pub const PATIENCE: Duration = Duration::from_secs(15);
const RESEND: Duration = Duration::from_millis(100);
/// Test bound: how long the client waits for echoes after its last datagram.
const STRAGGLERS: Duration = Duration::from_secs(1);
const REPORT: &[u8] = b"how many";

/// What one measured run saw.
#[derive(Debug)]
pub struct Measured {
    pub sent: u32,
    /// Where the client's channel sends: the server end of whatever carries it.
    pub remote: SocketAddr,
    /// Datagrams the server received, of `sent`.
    pub up: u32,
    /// Echoes the client received, of `up`.
    pub down: u32,
    /// Sequence numbers no echo came back for.
    pub lost: Vec<u32>,
}

fn payload(seq: u32, len: usize) -> Vec<u8> {
    let mut bytes = vec![0u8; len];
    bytes[..4].copy_from_slice(&seq.to_be_bytes());
    bytes
}

/// Echoes each session's datagrams, and answers `REPORT` with how many it received.
pub fn udp_echo_server() -> impl NetKernel<StackedRatchet> + 'static {
    ClientConnectListenerKernel::<_, _, StackedRatchet>::new(
        |mut connection: CitadelClientServerConnection<StackedRatchet>| async move {
            let (mut tx, mut rx) = connection.take_channel().unwrap().split();
            let udp = match connection.udp_channel_rx.take() {
                Some(rx) => tokio::time::timeout(UDP_WAIT, rx)
                    .await
                    .ok()
                    .and_then(Result::ok),
                None => None,
            };
            let received = Arc::new(Mutex::new(0u32));
            let echo = udp.map(|udp| {
                let (udp_tx, mut udp_rx) = udp.split();
                let counted = received.clone();
                tokio::spawn(async move {
                    while let Some(datagram) = udp_rx.next().await {
                        *counted.lock().unwrap() += 1;
                        let _ = udp_tx.unbounded_send(datagram.as_ref());
                    }
                })
            });
            while let Some(msg) = rx.next().await {
                if msg.as_ref() == REPORT {
                    let count = *received.lock().unwrap();
                    tx.send(SecBuffer::from(&count.to_be_bytes()[..])).await?;
                } else {
                    tx.send(msg).await?;
                }
            }
            drop(echo);
            Ok(())
        },
    )
}

/// The client's datagram channel, if one arrives within [`UDP_WAIT`].
/// Sends `text` until its echo arrives on the channel, or [`PATIENCE`] passes.
pub async fn echoes(
    tx: &OutboundUdpSender,
    rx: &mut (impl futures::Stream<Item = SecBuffer> + Unpin),
    text: &[u8],
) -> bool {
    let deadline = tokio::time::Instant::now() + PATIENCE;
    while tokio::time::Instant::now() < deadline {
        let _ = tx.unbounded_send(text);
        if let Ok(Some(echo)) = tokio::time::timeout(RESEND, rx.next()).await {
            if echo.as_ref() == text {
                return true;
            }
        }
    }
    false
}

/// Waits until the channel has moved past `moves` onto `carrier`; what it is on after
/// [`PATIENCE`] otherwise.
pub async fn moved_onto(
    tx: &OutboundUdpSender,
    carrier: DatagramCarrier,
    moves: u64,
) -> (DatagramCarrier, u64) {
    let deadline = tokio::time::Instant::now() + PATIENCE;
    loop {
        let now = tx.carrier();
        if (now.0 == carrier && now.1 > moves) || tokio::time::Instant::now() >= deadline {
            return now;
        }
        tokio::time::sleep(RESEND).await;
    }
}

pub async fn take_udp(
    conn: &mut CitadelClientServerConnection<StackedRatchet>,
) -> Option<UdpChannel<StackedRatchet>> {
    let rx = conn.udp_channel_rx.take()?;
    tokio::time::timeout(UDP_WAIT, rx).await.ok()?.ok()
}

/// Sends `count` datagrams of `len` bytes, one each `pace`, from the moment the channel arrives;
/// counts the echoes, then asks the server how many it received.
pub async fn measure(
    conn: &mut CitadelClientServerConnection<StackedRatchet>,
    udp: UdpChannel<StackedRatchet>,
    count: u32,
    len: usize,
    pace: Duration,
) -> Result<Measured, NetworkError> {
    let (udp_tx, mut udp_rx) = udp.split();
    let remote = udp_tx.remote_addr();
    let echoed = Arc::new(Mutex::new(BTreeSet::new()));
    let seen = echoed.clone();
    let counting = tokio::spawn(async move {
        while let Some(datagram) = udp_rx.next().await {
            let seq = u32::from_be_bytes(datagram.as_ref()[..4].try_into().unwrap());
            seen.lock().unwrap().insert(seq);
        }
    });
    for seq in 0..count {
        udp_tx.unbounded_send(payload(seq, len).as_slice())?;
        tokio::time::sleep(pace).await;
    }
    tokio::time::sleep(STRAGGLERS).await;
    counting.abort();
    let (mut tx, mut rx) = conn.take_channel().expect("the reliable channel").split();
    tx.send(SecBuffer::from(REPORT)).await?;
    let report = rx.next().await.expect("the server's report");
    let up = u32::from_be_bytes(report.as_ref().try_into().unwrap());
    let echoed = echoed.lock().unwrap();
    let lost = (0..count).filter(|seq| !echoed.contains(seq)).collect();
    Ok(Measured {
        sent: count,
        remote,
        up,
        down: echoed.len() as u32,
        lost,
    })
}

/// Registers to `endpoint` over `routes`, signs in with `udp_mode` and `links`, and runs `body` on
/// the connection, against `server`.
pub async fn over_route<F, Fut>(
    server: NodeFuture<'static, impl NetKernel<StackedRatchet> + 'static>,
    endpoint: WebSocketEndpoint,
    routes: WebTransportRoutes,
    udp_mode: UdpMode,
    links: LinkManagerMode,
    body: F,
) -> Result<(), NetworkError>
where
    F: FnOnce(CitadelClientServerConnection<StackedRatchet>) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
{
    let username = format!("wtd_{}", &Uuid::new_v4().to_string()[..8]);
    let client_kernel = ReconnectionTestKernel::new(
        Arc::new(NodeState::default()),
        move |remote: NodeRemote<StackedRatchet>, _state: Arc<NodeState>| async move {
            let (password, verification) = ("password123", CertVerification::SelfSignedAccepted);
            let settings = citadel_sdk::prelude::default_session_security_settings();
            let name = username.as_str();
            remote
                .register_to_endpoint(endpoint, name, name, password, settings, None, verification)
                .await?;
            let auth = AuthenticationRequest::credentialed(username.clone(), password);
            let standard = ConnectMode::Standard { force_login: false };
            let conn = remote
                .connect(auth, standard, udp_mode, None, settings, None, verification)
                .await?;
            body(conn).await
        },
    );
    let client = citadel_sdk::test_common::node_builder()
        .with_link_manager(links)
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_backend(BackendType::InMemory)
        .with_insecure_skip_cert_verification()
        .with_webtransport_routes(routes)
        .build(client_kernel)
        .unwrap();
    let task = async move {
        tokio::select! {
            res = server => Err(NetworkError::msg(format!("server ended: {:?}", res.map(|_| ())))),
            res = client => res.map(|_| ()),
        }
    };
    citadel_io::time::runnable_timeout(Duration::from_secs(90), task)
        .await
        .expect("timed out")
}
