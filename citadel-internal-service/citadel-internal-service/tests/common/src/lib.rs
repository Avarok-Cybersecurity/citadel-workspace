#![allow(dead_code)]
pub mod agent_ilm;
pub mod coturn;
pub mod group;
pub mod group_rejoin;
pub mod group_send;
pub mod media_open;
pub mod multi_window;
pub mod network_view;
pub mod node_settings;
mod ports;
pub mod pq;
pub mod pq_accounts;
pub mod pq_files;
pub mod pq_window;
mod pq_window_bridge;
pub mod slow_downlink;
pub mod stored_agent;
pub mod takeover;
pub mod unattended;
/// The session settings a test names when the test is not about them: the SDK's named choice
/// for a session whose application chooses none.
pub use citadel_sdk::prelude::default_session_security_settings;
pub use ports::{get_free_port, get_free_port_block};

/// The launch token every test agent's notice plane admits (kernel/notices).
pub const TEST_NOTICE_TOKEN: &str = "test-notice-token-for-the-menu-bar-app";

pub fn test_notice_token() -> citadel_internal_service::kernel::notices::NoticeToken {
    citadel_internal_service::kernel::notices::NoticeToken::new(TEST_NOTICE_TOKEN.to_string())
        .expect("a non-empty token")
}
pub mod turn_accept;
pub mod turn_harness;

use crate::node_settings::TestNode;
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::StunServers;
use citadel_internal_service_connector::connector::{
    InternalServiceConnector, WrappedSink, WrappedStream,
};
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
pub mod browser_caller;
pub use browser_caller::BindableInterface;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    FileTransferTickNotification, InternalServiceRequest, InternalServiceResponse, P2pPathReport,
    PeerConnectNotification, PeerConnectSuccess, PeerRegisterNotification, PeerRegisterSuccess,
    PeerTurnConfig,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use core::panic;
use futures::{SinkExt, StreamExt};
use std::error::Error;
use std::future::Future;
use std::net::{SocketAddr, TcpListener};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

/// What a test agent demands of a test server's certificate: test servers are self-signed.
pub const TEST_SERVER_CERTIFICATE: CertVerification = CertVerification::SelfSignedAccepted;

/// The tenant host suffix every test agent is given: production's, which no test dials (they
/// reach their servers by address or `ws://` URL). The agent requires one, so the tests pass one.
pub fn test_tenant_hosts() -> citadel_internal_service::TenantHostSuffix {
    citadel_internal_service::TenantHostSuffix::parse(".work.avarok.net")
        .expect("the test suffix is valid")
}

/// A browser-transfer root of this test's own: a fresh temporary directory, never the
/// shared `$TMPDIR/citadel-browser-transfers`, whose 256 MiB cap every earlier run's leftovers
/// counted against. Call it inside the test's runtime: a task of that runtime holds the
/// directory, so it is removed when the test ends and the runtime drops its tasks.
pub fn test_transfers() -> citadel_internal_service::BrowserTransferRoot {
    let dir = tempfile::tempdir().expect("a temporary directory for the test's browser transfers");
    let root = citadel_internal_service::BrowserTransferRoot::at(dir.path().join("transfers"));
    drop(tokio::spawn(async move {
        let _dir = dir;
        std::future::pending::<()>().await
    }));
    root
}

/// A launcher that never starts an application: no integration test may open a window on the
/// machine running it. Every call is refused.
pub fn test_launcher() -> std::sync::Arc<dyn citadel_internal_service::OsLauncher> {
    struct NeverLaunches;
    impl citadel_internal_service::OsLauncher for NeverLaunches {
        fn open(&self, path: &std::path::Path) -> Result<(), String> {
            Err(format!("a test does not open {}", path.display()))
        }
        fn reveal(&self, path: &std::path::Path) -> Result<(), String> {
            Err(format!("a test does not show {}", path.display()))
        }
    }
    std::sync::Arc::new(NeverLaunches)
}

pub fn setup_log() {
    citadel_sdk::logging::setup_log();
    std::panic::set_hook(Box::new(|info| {
        // The MESSAGE, not just the location.
        //
        // `{:?}` on PanicHookInfo renders the payload as `Any { .. }`, so every
        // failing test in this suite reported a file and a line number and
        // nothing about what went wrong -- a CI leg could go red for weeks
        // saying only that it had. The payload is a &str for `panic!("...")`
        // and a String for a formatted one; neither is reachable through Debug.
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| (*s).to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "<non-string panic payload>".to_string());

        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "<unknown location>".to_string());

        citadel_sdk::logging::error!(target: "citadel", "Panic at {location}: {message}");
        // Also to stderr: the tracing subscriber is filtered by RUST_LOG, and a
        // panic is not something a log level should be able to hide.
        eprintln!("Panic at {location}: {message}");
        std::process::exit(1);
    }));
}

/// `A` is what `Register.server_addr` is built from: a `SocketAddr` for the
/// in-process servers most tests start, or a `ws(s)://` URL string for a server
/// reached by WebSocket.
pub struct RegisterAndConnectItems<
    T: Into<String>,
    R: Into<String>,
    S: Into<SecBuffer>,
    Q: Into<PreSharedKey>,
    A: ToString = SocketAddr,
> {
    pub internal_service_addr: SocketAddr,
    pub server_addr: A,
    pub full_name: T,
    pub username: R,
    pub password: S,
    pub pre_shared_key: Option<Q>,
}

/// The agent a test runs in-process, over TCP.
pub type TestService = CitadelWorkspaceService<TcpIOInterface, StackedRatchet>;

pub type InternalServicesFutures =
    Pin<Box<dyn Future<Output = Result<(), Box<dyn Error>>> + Send + 'static>>;

pub type PeerReturnHandle = (
    UnboundedSender<InternalServiceRequest>,
    UnboundedReceiver<InternalServiceResponse>,
    u64,
);

pub trait PeerServiceHandles {
    fn take_next_service_handle(&mut self) -> PeerReturnHandle;
}

impl PeerServiceHandles for Vec<PeerReturnHandle> {
    fn take_next_service_handle(&mut self) -> PeerReturnHandle {
        self.remove(0)
    }
}

pub fn generic_error<T: ToString>(msg: T) -> Box<dyn Error> {
    Box::new(std::io::Error::other(msg.to_string()))
}

pub async fn register_and_connect_to_server<
    T: Into<String>,
    R: Into<String>,
    S: Into<SecBuffer>,
    Q: Into<PreSharedKey>,
    A: ToString,
>(
    services_to_create: Vec<RegisterAndConnectItems<T, R, S, Q, A>>,
) -> Result<
    Vec<(
        UnboundedSender<InternalServiceRequest>,
        UnboundedReceiver<InternalServiceResponse>,
        u64,
    )>,
    Box<dyn Error>,
> {
    info!(target = "citadel", "Registering and Connecting To Server");
    let mut return_results: Vec<(
        UnboundedSender<InternalServiceRequest>,
        UnboundedReceiver<InternalServiceResponse>,
        u64,
    )> = Vec::new();

    for item in services_to_create {
        let (mut sink, mut stream) = InternalServiceConnector::connect(item.internal_service_addr)
            .await?
            .split();

        let username = item.username.into();
        let full_name = item.full_name.into();
        let password = item.password.into();
        let server_password: Option<PreSharedKey> = item.pre_shared_key.map(|x| x.into());
        let session_security_settings = SessionSecuritySettingsBuilder::default().build()?;

        info!(target = "citadel", "Sending Register Request");
        let register_command = InternalServiceRequest::Register {
            resume_lifetime_s: None,
            request_id: Uuid::new_v4(),
            server_addr: item.server_addr.to_string(),
            full_name,
            username: username.clone(),
            proposed_password: password.clone(),
            session_security_settings,
            connect_after_register: false,
            server_password: server_password.clone(),
            admission_token: None,
        };
        send(&mut sink, register_command).await?;

        let response_packet = stream.next().await.unwrap();

        if let InternalServiceResponse::RegisterSuccess(
            citadel_internal_service_types::RegisterSuccess { .. },
        ) = response_packet
        {
            info!(
                target = "citadel",
                "RegisterSuccess Received, Now Connecting"
            );
            // now, connect to the server
            let command = InternalServiceRequest::Connect {
                resume_lifetime_s: None,
                username,
                server_address: item.server_addr.to_string(),
                password: Some(password),
                security_key: false,
                recovery_phrase: None,
                connect_mode: citadel_sdk::prelude::ConnectMode::Standard { force_login: false },
                udp_mode: Default::default(),
                keep_alive_timeout: None,
                session_security_settings,
                request_id: Uuid::new_v4(),
                server_password: server_password.clone(),
                admission_token: None,
            };

            send(&mut sink, command).await?;

            let response_packet = stream.next().await.unwrap();
            if let InternalServiceResponse::ConnectSuccess(
                citadel_internal_service_types::ConnectSuccess { cid, .. },
            ) = response_packet
            {
                info!(
                    target = "citadel",
                    "ConnectSuccess Received, Creating Service Channels"
                );
                let (to_service_sender, from_service) = bridge_to_test(sink, stream);
                return_results.push((to_service_sender, from_service, cid));
            } else {
                panic!("Connection to server was not a success");
            }
        } else {
            panic!("Registration to server was not a success");
        }
    }
    Ok(return_results)
}

/// One internal service per address, each with one session registered and connected to a
/// shared server. No peer registration or connection is made.
pub async fn services_connected_to_one_server<R: Ratchet>(
    int_svc_addrs: Vec<SocketAddr>,
    server_session_password: Option<PreSharedKey>,
) -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
    services_connected_to_one_server_on::<R, TcpIOInterface>(int_svc_addrs, server_session_password)
        .await
}

/// As above, with the agents' clients on interface `I` (see browser_caller.rs).
pub async fn services_connected_to_one_server_on<R: Ratchet, I: BindableInterface>(
    int_svc_addrs: Vec<SocketAddr>,
    server_session_password: Option<PreSharedKey>,
) -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
    // TCP client (GUI, CLI) -> internal service -> empty kernel server(s)
    let (server, server_bind_address) = if server_session_password.is_some() {
        server_info_skip_cert_verification_with_password::<R>(
            server_session_password.clone().unwrap(),
        )
    } else {
        server_info_skip_cert_verification::<R>()
    };
    tokio::task::spawn(server);
    services_connected_to_server_at::<R, I>(
        int_svc_addrs,
        server_bind_address,
        server_session_password,
    )
    .await
}

/// As [`services_connected_to_one_server_on`], against a server the caller runs at
/// `server_bind_address`, so the caller knows where every account is registered.
pub async fn services_connected_to_server_at<R: Ratchet, I: BindableInterface>(
    int_svc_addrs: Vec<SocketAddr>,
    server_bind_address: SocketAddr,
    server_session_password: Option<PreSharedKey>,
) -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
    let mut internal_services: Vec<InternalServicesFutures> = Vec::new();

    // Spawn Internal Services with given addresses
    for int_svc_addr_iter in int_svc_addrs.clone() {
        let bind_address_internal_service = int_svc_addr_iter;
        info!(target: "citadel", "Internal Service Spawning");
        let internal_service_kernel = CitadelWorkspaceService::<I, R>::new(
            I::bind(bind_address_internal_service).await?,
            citadel_internal_service::SERVER_RECONNECT,
            crate::test_transfers(),
            crate::test_launcher(),
            crate::TEST_SERVER_CERTIFICATE,
            crate::test_tenant_hosts(),
        )
        .with_notice_token(test_notice_token());
        let internal_service = test_stun_servers()
            .apply(&mut NodeBuilder::default())
            .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
            .with_backend(test_backend())
            .with_node_type(NodeType::Peer)
            .with_insecure_skip_cert_verification()
            .as_test_agent(&internal_service_kernel)
            .build(internal_service_kernel)?;

        // Add NodeFuture for Internal Service to Vector to be spawned
        internal_services.push(Box::pin(async move {
            match internal_service.await {
                Err(err) => Err(Box::from(err)),
                _ => Ok(()),
            }
        }));
    }
    spawn_services(internal_services);

    // Give time for both the Server and Internal Service to run
    tokio::time::sleep(Duration::from_millis(2000)).await;

    // Set Info for Vector of Peers
    let mut to_spawn: Vec<RegisterAndConnectItems<String, String, Vec<u8>, PreSharedKey>> =
        Vec::new();
    for (peer_number, int_svc_addr_iter) in int_svc_addrs.clone().iter().enumerate() {
        let bind_address_internal_service = *int_svc_addr_iter;
        to_spawn.push(RegisterAndConnectItems {
            internal_service_addr: bind_address_internal_service,
            server_addr: server_bind_address,
            full_name: format!("Peer {peer_number}"),
            username: format!("peer.{peer_number}"),
            password: format!("secret_{peer_number}").into_bytes().to_owned(),
            pre_shared_key: server_session_password.clone(),
        });
    }

    // Registers and Connects all peers to Server
    register_and_connect_to_server(to_spawn).await
}

pub async fn register_and_connect_to_server_then_peers<R: Ratchet>(
    int_svc_addrs: Vec<SocketAddr>,
    server_session_password: Option<PreSharedKey>,
    peer_session_password: Option<PreSharedKey>,
) -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
    register_and_connect_to_server_then_peers_with_udp::<R>(
        int_svc_addrs,
        server_session_password,
        peer_session_password,
        Default::default(),
    )
    .await
}

/// `register_and_connect_to_server_then_peers`, with the peer connection's
/// `UdpMode` stated explicitly.
///
/// The default is `Disabled`, so without this no Rust test can reach the media
/// path at all — see `connect_p2p_with_udp`.
pub async fn register_and_connect_to_server_then_peers_with_udp<R: Ratchet>(
    int_svc_addrs: Vec<SocketAddr>,
    server_session_password: Option<PreSharedKey>,
    peer_session_password: Option<PreSharedKey>,
    udp_mode: citadel_sdk::prelude::UdpMode,
) -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
    let returned_service_info =
        services_connected_to_one_server::<R>(int_svc_addrs, server_session_password).await?;
    connect_every_pair(returned_service_info, peer_session_password, udp_mode).await
}

/// Two or more agents whose clients are treated like a browser page: a client
/// cannot name a file by path unless the agent handed that path out.
pub async fn register_and_connect_to_server_then_peers_as_browser<R: Ratchet>(
    int_svc_addrs: Vec<SocketAddr>,
) -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
    let services = services_connected_to_one_server_on::<R, browser_caller::BrowserLikeTcp>(
        int_svc_addrs,
        None,
    )
    .await?;
    connect_every_pair(services, None, Default::default()).await
}

pub async fn connect_every_pair(
    mut returned_service_info: Vec<PeerReturnHandle>,
    peer_session_password: Option<PreSharedKey>,
    udp_mode: citadel_sdk::prelude::UdpMode,
) -> Result<Vec<PeerReturnHandle>, Box<dyn Error>> {
    info!(
        target = "citadel",
        "Starting Registration and Connection between peers"
    );
    // Registers and Connects all peers to Each Other Peer
    for service_index in 0..returned_service_info.len() {
        let (item, neighbor_items) = {
            let (_, second) = returned_service_info.split_at_mut(service_index);
            let (element, remainder) = second.split_at_mut(1);
            (&mut element[0], remainder)
        };

        let (ref mut to_service_a, ref mut from_service_a, cid_a) = item;
        for neighbor in neighbor_items {
            let (ref mut to_service_b, ref mut from_service_b, cid_b) = neighbor;
            let session_security_settings = SessionSecuritySettingsBuilder::default().build()?;
            register_p2p(
                to_service_a,
                from_service_a,
                *cid_a,
                to_service_b,
                from_service_b,
                *cid_b,
                session_security_settings,
                peer_session_password.clone(),
            )
            .await?;

            connect_p2p_with_udp(
                to_service_a,
                from_service_a,
                *cid_a,
                to_service_b,
                from_service_b,
                *cid_b,
                session_security_settings,
                peer_session_password.clone(),
                udp_mode,
            )
            .await?;
        }
    }
    Ok(returned_service_info)
}

#[allow(clippy::too_many_arguments)]
pub async fn register_p2p(
    to_service_a: &mut UnboundedSender<InternalServiceRequest>,
    from_service_a: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_a: u64,
    to_service_b: &mut UnboundedSender<InternalServiceRequest>,
    from_service_b: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_b: u64,
    session_security_settings: SessionSecuritySettings,
    session_password: Option<PreSharedKey>,
) -> Result<(), Box<dyn Error>> {
    // Service A Requests to Register with Service B
    to_service_a
        .send(InternalServiceRequest::PeerRegister {
            request_id: Uuid::new_v4(),
            cid: cid_a,
            peer_cid: cid_b,
            session_security_settings,
            connect_after_register: false,
            peer_session_password: session_password.clone(),
        })
        .unwrap();

    // Service B receives Register Request from Service A
    let inbound_response = from_service_b.recv().await.unwrap();
    match inbound_response {
        InternalServiceResponse::PeerRegisterNotification(PeerRegisterNotification {
            cid,
            peer_cid,
            peer_username: _,
            request_id: _,
        }) => {
            assert_eq!(cid, cid_b);
            assert_eq!(peer_cid, cid_a);
        }
        _ => {
            panic!(
                "Peer B didn't get the PeerRegisterNotification, instead got {inbound_response:?}"
            );
        }
    }

    // Service B Sends Register Request to Accept
    to_service_b
        .send(InternalServiceRequest::PeerRegister {
            request_id: Uuid::new_v4(),
            cid: cid_b,
            peer_cid: cid_a,
            session_security_settings,
            connect_after_register: false,
            peer_session_password: session_password,
        })
        .unwrap();

    // Receive Register Success Responses
    let resp = from_service_a.recv().await.unwrap();
    let InternalServiceResponse::PeerRegisterSuccess(PeerRegisterSuccess { cid, peer_cid, .. }) =
        resp
    else {
        panic!("Invalid signal")
    };
    assert_eq!(cid, cid_a);
    assert_eq!(peer_cid, cid_b);

    let resp = from_service_b.recv().await.unwrap();
    let InternalServiceResponse::PeerRegisterSuccess(PeerRegisterSuccess { cid, peer_cid, .. }) =
        resp
    else {
        panic!("Invalid signal")
    };
    assert_eq!(cid, cid_b);
    assert_eq!(peer_cid, cid_a);

    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub async fn connect_p2p(
    to_service_a: &mut UnboundedSender<InternalServiceRequest>,
    from_service_a: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_a: u64,
    to_service_b: &mut UnboundedSender<InternalServiceRequest>,
    from_service_b: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_b: u64,
    session_security_settings: SessionSecuritySettings,
    session_password: Option<PreSharedKey>,
) -> Result<(), Box<dyn Error>> {
    connect_p2p_with_udp(
        to_service_a,
        from_service_a,
        cid_a,
        to_service_b,
        from_service_b,
        cid_b,
        session_security_settings,
        session_password,
        Default::default(),
    )
    .await
}

/// `connect_p2p`, with the peer connection's `UdpMode` stated explicitly.
///
/// Every path in this harness passed `udp_mode: Default::default()`, and that
/// default is `Disabled` — so no Rust test had ever brought a peer connection up
/// with UDP, and the whole media path was exercised only by the browser suite.
/// That is why a bug as blunt as `UdpState::Pending` holding one receiver and
/// dropping the other (fixed in dfb50a2) could only be caught in CI.
#[allow(clippy::too_many_arguments)]
pub async fn connect_p2p_with_udp(
    to_service_a: &mut UnboundedSender<InternalServiceRequest>,
    from_service_a: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_a: u64,
    to_service_b: &mut UnboundedSender<InternalServiceRequest>,
    from_service_b: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_b: u64,
    session_security_settings: SessionSecuritySettings,
    session_password: Option<PreSharedKey>,
    udp_mode: citadel_sdk::prelude::UdpMode,
) -> Result<(), Box<dyn Error>> {
    connect_p2p_with_turn(
        to_service_a,
        from_service_a,
        cid_a,
        to_service_b,
        from_service_b,
        cid_b,
        session_security_settings,
        session_password,
        udp_mode,
        [None, None],
    )
    .await
    .map(|_| ())
}

/// `connect_p2p_with_udp`, with each side's TURN config (`[a, b]`) stated explicitly.
/// Returns the path each side's `PeerConnectSuccess` reported, `[a, b]`.
#[allow(clippy::too_many_arguments)]
pub async fn connect_p2p_with_turn(
    to_service_a: &mut UnboundedSender<InternalServiceRequest>,
    from_service_a: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_a: u64,
    to_service_b: &mut UnboundedSender<InternalServiceRequest>,
    from_service_b: &mut UnboundedReceiver<InternalServiceResponse>,
    cid_b: u64,
    session_security_settings: SessionSecuritySettings,
    session_password: Option<PreSharedKey>,
    udp_mode: citadel_sdk::prelude::UdpMode,
    turn: [Option<PeerTurnConfig>; 2],
) -> Result<[P2pPathReport; 2], Box<dyn Error>> {
    let [turn_a, turn_b] = turn;
    // Service A Requests To Connect
    to_service_a
        .send(InternalServiceRequest::PeerConnect {
            request_id: Uuid::new_v4(),
            cid: cid_a,
            peer_cid: cid_b,
            udp_mode,
            session_security_settings,
            peer_session_password: session_password.clone(),
            turn: turn_a,
        })
        .unwrap();

    // Service B Receives Connect Request from Service A
    let inbound_response = from_service_b.recv().await.unwrap();
    let answered_by_agent = match inbound_response {
        InternalServiceResponse::PeerConnectNotification(PeerConnectNotification {
            cid,
            peer_cid,
            session_security_settings: _,
            udp_mode: _,
            request_id: _,
            answered_by_agent,
        }) => {
            assert_eq!(cid, cid_b);
            assert_eq!(peer_cid, cid_a);
            answered_by_agent
        }
        _ => {
            panic!("Peer B didn't get the PeerConnectNotification");
        }
    };

    // Service B's window accepts, unless B's agent answers the offer itself (with the
    // peer session password B's window gave on registering): a window answering too
    // would race the agent's own answer.
    if !answered_by_agent {
        to_service_b
            .send(InternalServiceRequest::PeerConnect {
                request_id: Uuid::new_v4(),
                cid: cid_b,
                peer_cid: cid_a,
                udp_mode,
                session_security_settings,
                peer_session_password: session_password,
                turn: turn_b,
            })
            .unwrap();
    }

    // Receive Connect Success Responses
    let mut paths = Vec::with_capacity(2);
    for (rx, me, peer) in [
        (from_service_a, cid_a, cid_b),
        (from_service_b, cid_b, cid_a),
    ] {
        let signal = rx.recv().await.unwrap();
        let InternalServiceResponse::PeerConnectSuccess(PeerConnectSuccess {
            cid,
            peer_cid,
            path,
            upgrading,
            ..
        }) = signal
        else {
            panic!("Invalid signal: {signal:?}")
        };
        assert_eq!(cid, me);
        assert_eq!(peer_cid, peer);
        // The connection is usable over the relay now; settle the background upgrade so the
        // caller sees the final path and no path change arrives in the middle of its test.
        paths.push(settled_path(rx, me, peer, (path, upgrading)).await);
    }

    Ok([paths[0], paths[1]])
}

/// The agent's `PeerChannel::ensure_direct`: follows `cid`'s connection to `peer_cid` from the
/// path its `PeerConnectSuccess` reported until the background upgrade settles, returning the
/// first P2P path, or `ServerRelay` once no upgrade is pending. Other traffic on `rx` while it
/// waits is not expected here and is skipped (logged).
pub async fn settled_path(
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    peer_cid: u64,
    reported: (P2pPathReport, bool),
) -> P2pPathReport {
    let (mut path, mut upgrading) = reported;
    while path == P2pPathReport::ServerRelay && upgrading {
        match rx.recv().await.expect("service channel closed") {
            InternalServiceResponse::PeerPathChangedNotification(n)
                if n.cid == cid && n.peer_cid == peer_cid =>
            {
                path = n.path;
                upgrading = n.upgrading;
            }
            other => {
                info!(target: "citadel", "settled_path({cid} -> {peer_cid}) skipped {other:?}")
            }
        }
    }
    path
}

pub fn spawn_services(futures_to_spawn: Vec<InternalServicesFutures>) {
    let services_to_spawn = async move {
        let (returned_future, _, _) = futures::future::select_all(futures_to_spawn).await;
        match returned_future {
            Ok(_) => {
                info!(target: "citadel","Vital Internal Service Ended");
            }
            Err(err) => {
                citadel_sdk::logging::error!(target: "citadel", "Internal service error: {err:?}");
            }
        }
    };
    tokio::task::spawn(services_to_spawn);
}

/// Channels a test drives a localhost connection through, in place of the
/// connector's sink and stream.
pub fn bridge_to_test(
    mut sink: WrappedSink<TcpIOInterface>,
    mut stream: WrappedStream<TcpIOInterface>,
) -> (
    UnboundedSender<InternalServiceRequest>,
    UnboundedReceiver<InternalServiceResponse>,
) {
    let (to_service, from_service) = tokio::sync::mpsc::unbounded_channel();
    let service_to_test = async move {
        // take messages from the service and send them to from_service
        while let Some(msg) = stream.next().await {
            info!(target = "citadel", "Service to test {msg:?}");
            // The test dropped its receiver: it is over, and traffic still in
            // flight (media frames, late notifications) has nowhere to go.
            if to_service.send(msg).is_err() {
                break;
            }
        }
    };

    let (to_service_sender, mut from_test) = tokio::sync::mpsc::unbounded_channel();
    let test_to_service = async move {
        while let Some(msg) = from_test.recv().await {
            info!(target = "citadel", "Test to service {:?}", msg);
            // The service hung up: the test has finished and is tearing the
            // stack down, and a messenger's background tasks (an ILM tracker
            // sync, a flushed ACK) still had requests in flight. That is the
            // mirror of the "test dropped its receiver" case above, and it
            // used to `unwrap()` -- a BrokenPipe panic, which the panic hook
            // turns into exit(1) and so a failure of a test that had passed.
            if let Err(err) = send(&mut sink, msg).await {
                warn!(
                    target = "citadel",
                    "Service closed while the test was still sending: {err:?}"
                );
                break;
            }
        }
    };

    let internal_services: Vec<InternalServicesFutures> = vec![
        Box::pin(async move {
            test_to_service.await;
            Ok(())
        }),
        Box::pin(async move {
            service_to_test.await;
            Ok(())
        }),
    ];
    spawn_services(internal_services);
    (to_service_sender, from_service)
}

/// A further localhost connection to a running service, with no session on it:
/// what a second browser window opening the agent's socket is.
pub async fn open_localhost_connection(
    internal_service_addr: SocketAddr,
) -> Result<
    (
        UnboundedSender<InternalServiceRequest>,
        UnboundedReceiver<InternalServiceResponse>,
    ),
    Box<dyn Error>,
> {
    let (sink, stream) = InternalServiceConnector::connect(internal_service_addr)
        .await?
        .split();
    Ok(bridge_to_test(sink, stream))
}

pub async fn send<T: IOInterface>(
    sink: &mut WrappedSink<T>,
    command: InternalServiceRequest,
) -> Result<(), Box<dyn Error>> {
    sink.send(command).await?;
    Ok(())
}

/// A filesystem store in a fresh directory under the OS temp dir.
///
/// A node built with no backend gets the SDK's default: a filesystem store under
/// ~/.citadel, never removed. Every run of every test through these helpers left
/// one directory per node there -- 27,000 on one developer machine. In-memory is
/// not a substitute: RE-VFS file transfer needs a filesystem backend, and with
/// one in memory the transfer tests hang instead of failing. So: the same kind
/// of store, somewhere the OS cleans up.
pub fn test_backend() -> BackendType {
    let dir = std::env::temp_dir().join(format!("citadel-test-{}", uuid::Uuid::new_v4()));
    BackendType::Filesystem(dir.to_string_lossy().into_owned())
}

/// The STUN list every test agent is given. Loopback only: the tests build the
/// SDK with `localhost-testing`, which skips STUN entirely, so nothing is ever
/// sent to these. The agent still requires a list, so the tests pass one.
pub const TEST_STUN_SERVERS: &str = "127.0.0.1:3478,127.0.0.1:3479,127.0.0.1:3480";

pub fn test_stun_servers() -> StunServers {
    StunServers::parse(TEST_STUN_SERVERS).expect("TEST_STUN_SERVERS is a valid list")
}

pub fn server_test_node_skip_cert_verification<'a, K: NetKernel<R> + 'a, R: Ratchet>(
    kernel: K,
    opts: impl FnOnce(&mut NodeBuilder<R>),
) -> (NodeFuture<'a, K>, SocketAddr) {
    let tcp_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    server_test_node_on_listener(kernel, tcp_listener, opts)
}

/// As [`server_test_node_skip_cert_verification`], on a listener the caller bound.
pub fn server_test_node_on_listener<'a, K: NetKernel<R> + 'a, R: Ratchet>(
    kernel: K,
    tcp_listener: TcpListener,
    opts: impl FnOnce(&mut NodeBuilder<R>),
) -> (NodeFuture<'a, K>, SocketAddr) {
    let id = Some(citadel_sdk::test_common::TEST_SERVER_ID);
    server_test_node_named(kernel, tcp_listener, id, opts)
}

/// As [`server_test_node_on_listener`], its sessions resuming under `id`. One with none holds no
/// session either: only a server without managed links may leave its name out.
pub fn server_test_node_named<'a, K: NetKernel<R> + 'a, R: Ratchet>(
    kernel: K,
    tcp_listener: TcpListener,
    id: Option<ServerId>,
    opts: impl FnOnce(&mut NodeBuilder<R>),
) -> (NodeFuture<'a, K>, SocketAddr) {
    let mut builder = NodeBuilder::<R>::default();
    let bind_addr = tcp_listener.local_addr().unwrap();
    let builder = builder
        .with_stun_servers(test_stun_servers().as_slice().to_vec())
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_backend(test_backend())
        .with_node_type(NodeType::Server(bind_addr))
        .with_path_policy(citadel_sdk::test_common::localhost_path_policy())
        .with_server_limits(citadel_sdk::test_common::localhost_server_limits())
        .with_server_misc_settings(crate::pq::pq_server_misc())
        .as_test_node()
        .with_insecure_skip_cert_verification()
        .with_underlying_protocol(ServerMode::OrderedReliable(
            NativeOrderedReliableConfig::from_std_listener(tcp_listener).unwrap(),
        ));

    match id {
        Some(id) => builder.with_server_id(id),
        None => builder.with_link_manager(LinkManagerMode::Legacy),
    };
    (opts)(builder);

    (builder.build(kernel).unwrap(), bind_addr)
}

pub fn server_test_node_skip_cert_verification_with_password<
    'a,
    K: NetKernel<R> + 'a,
    R: Ratchet,
>(
    kernel: K,
    server_password: PreSharedKey,
    opts: impl FnOnce(&mut NodeBuilder<R>),
) -> (NodeFuture<'a, K>, SocketAddr) {
    let mut builder = NodeBuilder::<R>::default();
    let tcp_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let bind_addr = tcp_listener.local_addr().unwrap();
    let builder = builder
        .with_stun_servers(test_stun_servers().as_slice().to_vec())
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_backend(test_backend())
        .with_node_type(NodeType::Server(bind_addr))
        .with_server_id(citadel_sdk::test_common::TEST_SERVER_ID)
        .with_path_policy(citadel_sdk::test_common::localhost_path_policy())
        .with_server_limits(citadel_sdk::test_common::localhost_server_limits())
        .with_server_misc_settings(crate::pq::pq_server_misc())
        .as_test_node()
        .with_server_password(server_password)
        .with_insecure_skip_cert_verification()
        .with_underlying_protocol(ServerMode::OrderedReliable(
            NativeOrderedReliableConfig::from_std_listener(tcp_listener).unwrap(),
        ));

    (opts)(builder);

    (builder.build(kernel).unwrap(), bind_addr)
}

pub fn server_info_skip_cert_verification<'a, R: Ratchet>(
) -> (NodeFuture<'a, EmptyKernel<R>>, SocketAddr) {
    server_test_node_skip_cert_verification(EmptyKernel::<R>::default(), |_| {})
}

/// A server that holds no session whose link drops, as a release before managed links does: a
/// client's heal is refused at once, and the agent's own reconnect signs the session in again.
/// The tests of that reconnect run against one; with a managed server the protocol heals the link
/// itself and the reconnect never runs.
pub fn server_info_holding_no_session<'a, R: Ratchet>(
) -> (NodeFuture<'a, EmptyKernel<R>>, SocketAddr) {
    server_test_node_skip_cert_verification(EmptyKernel::<R>::default(), |builder| {
        let _ = builder.with_link_manager(LinkManagerMode::Legacy);
    })
}

pub fn server_info_skip_cert_verification_with_password<'a, R: Ratchet>(
    server_password: PreSharedKey,
) -> (NodeFuture<'a, EmptyKernel<R>>, SocketAddr) {
    server_test_node_skip_cert_verification_with_password(
        EmptyKernel::<R>::default(),
        server_password,
        |_| {},
    )
}

pub fn server_info_reactive_skip_cert_verification<'a, F, Fut, R: Ratchet>(
    f: F,
    opts: impl FnOnce(&mut NodeBuilder<R>),
) -> (NodeFuture<'a, Box<dyn NetKernel<R> + 'a>>, SocketAddr)
where
    F: Fn(CitadelClientServerConnection<R>) -> Fut + Send + Sync + 'a,
    Fut: Future<Output = Result<(), NetworkError>> + Send + Sync + 'a,
{
    server_test_node_skip_cert_verification(
        Box::new(ClientConnectListenerKernel::new(f)) as Box<dyn NetKernel<R>>,
        opts,
    )
}

pub struct ReceiverFileTransferKernel<R: Ratchet>(pub Option<NodeRemote<R>>, pub Arc<AtomicBool>);

#[async_trait]
impl<R: Ratchet> NetKernel<R> for ReceiverFileTransferKernel<R> {
    fn load_remote(&mut self, node_remote: NodeRemote<R>) -> Result<(), NetworkError> {
        self.0 = Some(node_remote);
        Ok(())
    }

    async fn on_start(&self) -> Result<(), NetworkError> {
        Ok(())
    }

    async fn on_node_event_received(&self, message: NodeResult<R>) -> Result<(), NetworkError> {
        citadel_sdk::logging::trace!(target: "citadel", "SERVER received {:?}", message);
        if let NodeResult::ObjectTransferHandle(object_transfer_handle) = message {
            let mut handle = object_transfer_handle.handle;
            let mut path = None;
            let mut is_revfs = false;
            // Automatically accept the transfer
            handle.accept().unwrap();

            use futures::StreamExt;
            while let Some(status) = handle.next().await {
                match status {
                    ObjectTransferStatus::ReceptionComplete => {
                        citadel_sdk::logging::trace!(target: "citadel", "Server has finished receiving the file!");
                        let mut cmp_path = PathBuf::from("..");
                        cmp_path.push("resources");
                        cmp_path.push("test");
                        cmp_path.set_extension("txt");
                        let cmp_data = tokio::fs::read(cmp_path).await.unwrap();
                        let streamed_data = tokio::fs::read(path.clone().unwrap()).await.unwrap();
                        if is_revfs {
                            assert_ne!(
                                cmp_data.as_slice(),
                                streamed_data.as_slice(),
                                "Original data and streamed data match - Should not match"
                            );
                        } else {
                            assert_eq!(
                                cmp_data.as_slice(),
                                streamed_data.as_slice(),
                                "Original data and streamed data does not match"
                            );
                        }
                    }
                    ObjectTransferStatus::ReceptionBeginning(file_path, vfm) => {
                        is_revfs = matches!(
                            vfm.transfer_type,
                            TransferType::RemoteEncryptedVirtualFilesystem { .. }
                        );
                        path = Some(file_path);
                        assert_eq!(vfm.name, "test.txt")
                    }
                    _ => {}
                }
            }
        }

        Ok(())
    }

    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        Ok(())
    }
}

pub fn server_info_file_transfer<'a, R: Ratchet>(
    switch: Arc<AtomicBool>,
) -> (NodeFuture<'a, ReceiverFileTransferKernel<R>>, SocketAddr) {
    let (server, bind_addr) =
        server_test_node_skip_cert_verification(ReceiverFileTransferKernel(None, switch), |_| {});
    (server, bind_addr)
}

pub async fn exhaust_stream_to_file_completion(
    cmp_path: PathBuf,
    svc: &mut UnboundedReceiver<InternalServiceResponse>,
) {
    exhaust_stream_to_file_completion_from(cmp_path, svc, None).await
}

/// As above, for a caller that has ALREADY taken the first tick off the stream.
///
/// A REVFS push is auto-accepted, so the receiver's first notification is
/// `ReceptionBeginning` rather than an offer — and a test that wants to assert
/// that has to consume the tick to look at it. `UnboundedReceiver` has no peek,
/// so the tick is handed back in rather than lost: without it the loop below
/// never sees the beginning, and its `expect("Never received the
/// ReceptionBeginning tick!")` fires on a transfer that began perfectly well.
pub async fn exhaust_stream_to_file_completion_from(
    cmp_path: PathBuf,
    svc: &mut UnboundedReceiver<InternalServiceResponse>,
    already_taken: Option<InternalServiceResponse>,
) {
    // Exhaust the stream for the receiver
    let mut path = None;
    let mut is_revfs = false;
    let cmp_file_name = cmp_path
        .file_name()
        .unwrap()
        .to_os_string()
        .into_string()
        .unwrap();
    let mut already_taken = already_taken;
    loop {
        let tick_response = match already_taken.take() {
            Some(first) => first,
            None => svc.recv().await.unwrap(),
        };
        match tick_response {
            InternalServiceResponse::FileTransferTickNotification(
                FileTransferTickNotification {
                    cid: _,
                    peer_cid: _,
                    status,
                    ..
                },
            ) => match status {
                ObjectTransferStatus::ReceptionBeginning(file_path, vfm) => {
                    path = Some(file_path);
                    is_revfs = matches!(
                        vfm.transfer_type,
                        TransferType::RemoteEncryptedVirtualFilesystem { .. }
                    );
                    info!(target: "citadel", "File Transfer (Receiving) Beginning");
                    assert_eq!(vfm.name, cmp_file_name)
                }
                ObjectTransferStatus::ReceptionTick(..) => {
                    info!(target: "citadel", "File Transfer (Receiving) Tick");
                }
                ObjectTransferStatus::ReceptionComplete => {
                    info!(target: "citadel", "File Transfer (Receiving) Completed");
                    let cmp_data = tokio::fs::read(cmp_path.clone()).await.unwrap();
                    let streamed_data = tokio::fs::read(
                        path.clone()
                            .expect("Never received the ReceptionBeginning tick!"),
                    )
                    .await
                    .unwrap();
                    if is_revfs {
                        // The locally stored contents should NEVER be the same as the plaintext for REVFS
                        assert_ne!(
                            cmp_data.as_slice(),
                            streamed_data.as_slice(),
                            "Original data and streamed data does not match"
                        );
                    } else {
                        assert_eq!(
                            cmp_data.as_slice(),
                            streamed_data.as_slice(),
                            "Original data and streamed data does not match"
                        );
                    }

                    return;
                }
                ObjectTransferStatus::TransferComplete => {
                    info!(target: "citadel", "File Transfer (Sending) Completed");
                    return;
                }
                ObjectTransferStatus::TransferBeginning => {
                    info!(target: "citadel", "File Transfer (Sending) Beginning");
                }
                ObjectTransferStatus::TransferTick(..) => {}
                _ => {
                    panic!("File Send Reception Status Yielded Unexpected Response")
                }
            },
            unexpected_response => {
                citadel_sdk::logging::warn!(target: "citadel", "Unexpected signal {unexpected_response:?}")
            }
        }
    }
}

pub async fn test_kv_for_service(
    to_service: &UnboundedSender<InternalServiceRequest>,
    from_service: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    peer_cid: Option<u64>,
) -> Result<(), Box<dyn Error>> {
    // test get_all_kv
    to_service.send(InternalServiceRequest::LocalDBGetAllKV {
        cid,
        peer_cid,
        request_id: Uuid::new_v4(),
    })?;

    if let InternalServiceResponse::LocalDBGetAllKVSuccess(resp) =
        from_service.recv().await.unwrap()
    {
        // The agent's hosted ILM keeps its own records in the same store.
        assert_eq!(resp.cid, cid);
        assert!(!resp.map.contains_key("tmp"), "{:?}", resp.map.keys());
        assert_eq!(peer_cid, resp.peer_cid);
    } else {
        panic!("Didn't get the LocalDBGetAllKVSuccess");
    }

    // test set_kv
    let value = Vec::from("Hello, World!");
    to_service.send(InternalServiceRequest::LocalDBSetKV {
        cid,
        peer_cid,
        key: "tmp".to_string(),
        value: value.clone(),
        request_id: Uuid::new_v4(),
    })?;

    if let InternalServiceResponse::LocalDBSetKVSuccess(resp) = from_service.recv().await.unwrap() {
        assert_eq!(resp.cid, cid);
        assert_eq!(peer_cid, resp.peer_cid);
        assert_eq!(resp.key, "tmp");
    } else {
        panic!("Didn't get the LocalDBSetKVSuccess");
    }

    // test get_kv
    to_service.send(InternalServiceRequest::LocalDBGetKV {
        cid,
        peer_cid,
        key: "tmp".to_string(),
        request_id: Uuid::new_v4(),
    })?;

    if let InternalServiceResponse::LocalDBGetKVSuccess(resp) = from_service.recv().await.unwrap() {
        assert_eq!(resp.cid, cid);
        assert_eq!(peer_cid, resp.peer_cid);
        assert_eq!(resp.key, "tmp");
        assert_eq!(&resp.value, &value);
    } else {
        panic!("Didn't get the LocalDBGetKVSuccess");
    }

    // test get_all_kv
    to_service.send(InternalServiceRequest::LocalDBGetAllKV {
        cid,
        peer_cid,
        request_id: Uuid::new_v4(),
    })?;

    if let InternalServiceResponse::LocalDBGetAllKVSuccess(resp) =
        from_service.recv().await.unwrap()
    {
        assert_eq!(resp.cid, cid);
        assert_eq!(peer_cid, resp.peer_cid);
        assert_eq!(resp.map.get("tmp"), Some(&value));
    } else {
        panic!("Didn't get the LocalDBGetAllKVSuccess");
    }

    // test delete_kv
    to_service.send(InternalServiceRequest::LocalDBDeleteKV {
        cid,
        peer_cid,
        key: "tmp".to_string(),
        request_id: Uuid::new_v4(),
    })?;

    if let InternalServiceResponse::LocalDBDeleteKVSuccess(resp) =
        from_service.recv().await.unwrap()
    {
        assert_eq!(resp.cid, cid);
        assert_eq!(peer_cid, resp.peer_cid);
        assert_eq!(resp.key, "tmp");
    } else {
        panic!("Didn't get the LocalDBDeleteKVSuccess");
    }

    Ok(())
}

/// What `register_and_connect_to_server` hands back per session.
pub type PeerHandle = (
    UnboundedSender<InternalServiceRequest>,
    UnboundedReceiver<InternalServiceResponse>,
    u64,
);

/// Opens a media session and reports how long the UDP channel took.
///
/// Shared, so the three tests differ only in how the peer connection was
/// established -- the variable under study.
pub async fn open_media_and_measure(
    tx: &UnboundedSender<InternalServiceRequest>,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    peer_cid: u64,
    label: &str,
) {
    let started = std::time::Instant::now();
    // Bounded: this failure presents as silence, and an unbounded wait would hang the suite
    // instead of failing it. A path still pending is asked again, as a window does.
    let asked =
        media_open::open_media_with(tx, rx, cid, peer_cid, None, Duration::from_secs(30)).await;
    match asked.result {
        Ok(opened) => {
            assert_eq!(
                opened.peer_cid, peer_cid,
                "{label}: opened against the wrong peer"
            );
            println!(
                "MEASURED {label}: {:?} (unreliable={}, {} ask(s))",
                started.elapsed(),
                opened.unreliable,
                asked.asks
            );
        }
        // The message names WHICH failure: no channel within the budget,
        // or a connection brought up with UDP disabled.
        Err(failed) => panic!(
            "{label}: media open failed after {:?}: {}",
            started.elapsed(),
            failed.message
        ),
    }
}

/// One internal service hosting two registered, server-connected sessions.
///
/// This is the browser's shape: one browser is one WebSocket is one service.
pub async fn two_sessions_on_one_service(
    tag: &str,
) -> Result<(PeerHandle, PeerHandle), Box<dyn Error>> {
    let (_, first, second) = two_sessions_on_one_service_at(tag).await?;
    Ok((first, second))
}

/// `two_sessions_on_one_service`, also naming the service's address so a test
/// can open further localhost connections to it. Session `i` is
/// `{tag}.{i}` / `secret_{i}`.
pub async fn two_sessions_on_one_service_at(
    tag: &str,
) -> Result<(SocketAddr, PeerHandle, PeerHandle), Box<dyn Error>> {
    let (server, server_bind_address) = server_info_skip_cert_verification::<StackedRatchet>();
    tokio::task::spawn(server);
    two_sessions_on_one_service_reaching(tag, [server_bind_address; 2]).await
}

/// As [`two_sessions_on_one_service_at`], against a server the caller runs, with session
/// `i` registering to `server_addrs[i]` -- so one of them can reach it through a proxy
/// that cuts only that session's link.
pub async fn two_sessions_on_one_service_reaching(
    tag: &str,
    server_addrs: [SocketAddr; 2],
) -> Result<(SocketAddr, PeerHandle, PeerHandle), Box<dyn Error>> {
    let (service_addr, mut sessions) = sessions_on_one_service_reaching(tag, &server_addrs).await?;
    let second = sessions.remove(1);
    let first = sessions.remove(0);
    Ok((service_addr, first, second))
}

/// One internal service hosting a registered, server-connected session per entry of
/// `server_addrs`, session `i` registering to `server_addrs[i]` as `{tag}.{i}` /
/// `secret_{i}`. The sessions come back in that order.
pub async fn sessions_on_one_service_reaching(
    tag: &str,
    server_addrs: &[SocketAddr],
) -> Result<(SocketAddr, Vec<PeerHandle>), Box<dyn Error>> {
    sessions_on_one_supervised_service(tag, server_addrs, None).await
}

/// `sessions_on_one_service_reaching`, the service supervising its accounts' links by `policy`
/// when given one (as the shipped agent does).
pub async fn sessions_on_one_supervised_service(
    tag: &str,
    server_addrs: &[SocketAddr],
    policy: Option<citadel_internal_service::SupervisorPolicy>,
) -> Result<(SocketAddr, Vec<PeerHandle>), Box<dyn Error>> {
    sessions_on_one_configured_service(tag, server_addrs, |service| match policy {
        Some(policy) => service.with_supervisor(policy),
        None => service,
    })
    .await
}

/// `sessions_on_one_service_reaching`, the service built by `configure` first.
pub async fn sessions_on_one_configured_service(
    tag: &str,
    server_addrs: &[SocketAddr],
    configure: impl FnOnce(TestService) -> TestService,
) -> Result<(SocketAddr, Vec<PeerHandle>), Box<dyn Error>> {
    let service_addr: SocketAddr = format!("127.0.0.1:{}", get_free_port()).parse().unwrap();
    let service = configure(
        CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
            service_addr,
            citadel_internal_service::SERVER_RECONNECT,
            crate::test_transfers(),
            crate::test_launcher(),
            crate::TEST_SERVER_CERTIFICATE,
            crate::test_tenant_hosts(),
        )
        .await?,
    );
    let internal_service = test_stun_servers()
        .apply(&mut NodeBuilder::default())
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_backend(BackendType::InMemory)
        .with_node_type(NodeType::Peer)
        .with_insecure_skip_cert_verification()
        .as_test_agent(&service)
        .build(service)?;
    tokio::task::spawn(internal_service);
    tokio::time::sleep(Duration::from_millis(1000)).await;

    let to_spawn = (0..server_addrs.len())
        .map(|i| RegisterAndConnectItems {
            internal_service_addr: service_addr,
            server_addr: server_addrs[i],
            full_name: format!("{tag} {i}"),
            username: format!("{tag}.{i}"),
            password: format!("secret_{i}").into_bytes(),
            pre_shared_key: None::<PreSharedKey>,
        })
        .collect();

    let sessions = register_and_connect_to_server(to_spawn).await.unwrap();
    Ok((service_addr, sessions))
}
