//! Two signed peers on managed nodes, each on a clock the test moves, behind a managed test
//! server on its own clock, for the tests of a link parked across a C2S session's end (reattach
//! v3, P2P.md §6). Peer 0 reaches the server through a [`KillableProxy`], so its stream can be cut
//! and its reattach refused until the server's grace expires. Registered (not transient)
//! accounts, so peer 0 can sign in again. The pair stays on the server relay (UDP off).

use crate::common::half_open::PASSWORD;
use crate::common::link_kill::KillableProxy;
use crate::common::{NodeState, ReconnectionTestKernel};
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use citadel_sdk::test_common::{node_builder, server_on, wait_for_peers, ManualClock, TestBarrier};
use futures::future::BoxFuture;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// Past any grace these tests run under (the test policy's is the owner's 5 minutes).
pub const PAST_GRACE: Duration = Duration::from_secs(3600);
/// A hang guard for one step of the scenario, not a latency assertion.
pub const STEP_WITHIN: Duration = Duration::from_secs(40);

/// One end of the pair, as its body gets it.
pub struct End {
    pub me: usize,
    pub remote: NodeRemote<StackedRatchet>,
    pub conn: CitadelClientServerConnection<StackedRatchet>,
    pub p2p: PeerConnectSuccess<StackedRatchet>,
    pub state: Arc<NodeState>,
    /// This node's clock.
    pub clock: Arc<ManualClock>,
    pub server_clock: Arc<ManualClock>,
    /// Peer 0's path to the server.
    pub proxy: KillableProxy,
    pub usernames: [String; 2],
}

pub type Body = Arc<dyn Fn(End) -> BoxFuture<'static, Result<(), NetworkError>> + Send + Sync>;

/// Waits until the pair's link resumes by proof: both offers were exchanged.
async fn resumable(p2p: &PeerConnectSuccess<StackedRatchet>, me: usize) {
    let cell = p2p.channel.p2p_path_cell();
    tokio::time::timeout(STEP_WITHIN, async {
        while !cell.resumes_by_proof() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("peer {me}: the link never resumed by proof"));
}

/// Moves the server's clock past its grace until `done` holds: the held session's deadline is
/// set when the server notices its stream end, which the test cannot see.
pub async fn expire_server_hold(server_clock: &ManualClock, done: impl Fn() -> bool) {
    tokio::time::timeout(STEP_WITHIN, async {
        while !done() {
            server_clock.advance(PAST_GRACE);
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    })
    .await
    .expect("the server's hold never expired");
}

/// Runs the pair: each end registers, signs in, links with the other and waits until the link
/// resumes by proof, then runs `body`.
pub async fn run_parked(body: Body) {
    citadel_logging::setup_log();
    TestBarrier::setup(2);
    let server_clock = ManualClock::new();
    let (server, server_addr) = server_on::<StackedRatchet>(server_clock.clone());
    let proxy = KillableProxy::start(server_addr).await;
    let id = &Uuid::new_v4().to_string()[..8];
    let usernames = [format!("pka_{id}"), format!("pkb_{id}")];
    let clients = futures::stream::FuturesUnordered::new();
    for me in 0..2 {
        let clock = ManualClock::new();
        let addr = if me == 0 { proxy.addr } else { server_addr };
        let (body, proxy, usernames) = (body.clone(), proxy.clone(), usernames.clone());
        let server_clock = server_clock.clone();
        let own_clock = clock.clone();
        let state = Arc::new(NodeState::default());
        let kernel = ReconnectionTestKernel::new(state, move |remote, state| async move {
            let name = usernames[me].as_str();
            remote
                .register_with_defaults(
                    addr,
                    name,
                    name,
                    PASSWORD,
                    CertVerification::SelfSignedAccepted,
                )
                .await?;
            let conn = remote
                .connect_with_defaults(
                    AuthenticationRequest::credentialed(name.to_string(), PASSWORD),
                    CertVerification::SelfSignedAccepted,
                )
                .await?;
            wait_for_peers().await;
            let p2p = connect(&conn, &usernames[1 - me]).await?;
            resumable(&p2p, me).await;
            wait_for_peers().await;
            let end = End {
                me,
                remote: remote.clone(),
                conn,
                p2p,
                state,
                clock: own_clock,
                server_clock,
                proxy,
                usernames,
            };
            body(end).await?;
            wait_for_peers().await;
            remote.shutdown().await
        });
        let mut builder = node_builder();
        let key = crate::kex_identity::Key::new(me as u8 + 1);
        let port: P2pKexIdentities = Arc::new(crate::kex_identity::Store::new(key));
        let _ = builder
            .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
            .with_direct_path(DirectPathPolicy::CONSERVATIVE)
            .with_link_manager(citadel_sdk::test_common::managed(clock))
            .with_p2p_kex_identity(port)
            .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level());
        let client = builder.build(kernel).unwrap();
        clients.push(async move { client.await.map(|_| ()) });
    }
    let clients = async move {
        use futures::TryStreamExt;
        clients.try_collect::<()>().await
    };
    // A hang guard for the whole pair, not a latency assertion.
    let result = tokio::time::timeout(Duration::from_secs(240), async move {
        tokio::select! {
            res = server => Err(NetworkError::msg(format!("the server ended first: {:?}", res.is_ok()))),
            res = clients => res,
        }
    })
    .await
    .expect("the test timed out");
    assert!(result.is_ok(), "{result:?}");
}

/// Links with `peer` over the server relay only.
async fn connect(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    peer: &str,
) -> Result<PeerConnectSuccess<StackedRatchet>, NetworkError> {
    let handle = conn.propose_target(conn.cid, peer.to_string()).await?;
    let _ = handle.register_to_peer().await?;
    handle
        .connect_to_peer_custom(
            citadel_sdk::prelude::default_session_security_settings(),
            UdpMode::Disabled,
            Default::default(),
        )
        .await
}
