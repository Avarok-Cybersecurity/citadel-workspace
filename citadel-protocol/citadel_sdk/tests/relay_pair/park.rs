//! Two signed peers on managed nodes, each on a clock the test moves, behind a managed test
//! server on its own clock, for the tests of a link parked across a C2S session's end (reattach
//! v3, P2P.md §6). Peer 0 reaches the server through a [`KillableProxy`], so its stream can be cut
//! and its reattach refused until the server's grace expires. Registered (not transient)
//! accounts, so peer 0 can sign in again. The managed campaign may take the pair direct mid-test:
//! a test that depends on the path pins it (`ensure_direct`).

pub(super) use super::join::{connect, resumable, sign_up};
use crate::common::link_kill::KillableProxy;
use crate::common::{NodeState, ReconnectionTestKernel};
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use citadel_sdk::test_common::{
    node_builder, server_routing, wait_for_peers, ManualClock, TestBarrier,
};
use citadel_types::proto::{HeldResumes, HeldResumesSwitch};
use futures::future::{BoxFuture, LocalBoxFuture};
use futures::StreamExt;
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
    /// The link's channel, settled: nothing either end sent is still on its way.
    pub tx: PeerChannelSendHalf<StackedRatchet>,
    pub rx: PeerChannelRecvHalf<StackedRatchet>,
    pub cell: P2pPathCell,
    pub state: Arc<NodeState>,
    /// This node's clock.
    pub clock: Arc<ManualClock>,
    pub server_clock: Arc<ManualClock>,
    /// Peer 0's path to the server.
    pub proxy: KillableProxy,
    pub usernames: [String; 2],
    /// Which resumes the server routes: as shipped, until a test changes it.
    pub resumes: HeldResumesSwitch,
    pub control: PathControl,
    pub datagrams: Datagrams,
}

/// The link's datagram channels: the first, when it carries any, and each one after it.
pub struct Datagrams {
    pub first: Option<tokio::sync::oneshot::Receiver<UdpChannel<StackedRatchet>>>,
    pub later: RestoredUdpChannels<StackedRatchet>,
}

pub type Body = Arc<dyn Fn(End) -> BoxFuture<'static, Result<(), NetworkError>> + Send + Sync>;

/// Settles the link, so each scenario starts with nothing in flight (what is in flight at a cut
/// is the link journal's, `a_resumed_link_loses_nothing_sent_across_the_cut`): each end sends one
/// message and reads the other's, then peer 0 leads a rekey round to its end. A message may start a round, and a round
/// ends with the loser's `LeaderCanFinish` to the leader; peer 0's own round begins only once no
/// other runs, so when it returns, neither end has anything on its way.
pub(super) async fn settle(
    p2p: PeerConnectSuccess<StackedRatchet>,
    me: usize,
) -> Result<
    (
        PeerChannelSendHalf<StackedRatchet>,
        PeerChannelRecvHalf<StackedRatchet>,
    ),
    NetworkError,
> {
    let remote = p2p.remote;
    let (mut tx, mut rx) = p2p.channel.split();
    tx.send(SecBuffer::from(&b"settling"[..])).await?;
    let read = tokio::time::timeout(STEP_WITHIN, rx.next())
        .await
        .expect("the link never carried a message");
    assert!(read.is_some(), "peer {me}: the link ended while settling");
    wait_for_peers().await;
    if me == 0 {
        tokio::time::timeout(STEP_WITHIN, async {
            while remote.rekey().await?.is_none() {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            Ok::<_, NetworkError>(())
        })
        .await
        .expect("the link's rekey never completed")?;
    }
    Ok((tx, rx))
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
    run_parked_with(|_| {}, body).await
}

/// [`run_parked`], with the peers' link policy as `edit` leaves the test policy.
pub async fn run_parked_with(edit: fn(&mut LinkPolicy), body: Body) {
    run_pair(edit, false, UdpMode::Disabled, body).await
}

/// [`run_parked`], with peer 1 behind a proxy of its own too (its `End::proxy`), so that both
/// ends' paths to the server can be cut.
pub async fn run_both_cut(body: Body) {
    run_pair(|_| {}, true, UdpMode::Disabled, body).await
}

/// [`run_parked`], with a link that carries datagrams.
pub async fn run_parked_with_datagrams(body: Body) {
    run_pair(|_| {}, false, UdpMode::Enabled, body).await
}

async fn run_pair(edit: fn(&mut LinkPolicy), both: bool, udp: UdpMode, body: Body) {
    citadel_logging::setup_log();
    TestBarrier::setup(2);
    let server_clock = ManualClock::new();
    let resumes = HeldResumesSwitch::new(HeldResumes::Vouched);
    let (server, server_addr) =
        server_routing::<StackedRatchet>(server_clock.clone(), resumes.clone());
    let proxy = KillableProxy::start(server_addr).await;
    let id = &Uuid::new_v4().to_string()[..8];
    let usernames = [format!("pka_{id}"), format!("pkb_{id}")];
    let clients = futures::stream::FuturesUnordered::new();
    for me in 0..2 {
        let clock = ManualClock::new();
        let proxy = match (both, me) {
            (true, 1) => KillableProxy::start(server_addr).await,
            _ => proxy.clone(),
        };
        let addr = if both || me == 0 {
            proxy.addr
        } else {
            server_addr
        };
        let (body, usernames) = (body.clone(), usernames.clone());
        let server_clock = server_clock.clone();
        let own_clock = clock.clone();
        let resumes = resumes.clone();
        let state = Arc::new(NodeState::default());
        let kernel = ReconnectionTestKernel::new(state, move |remote, state| async move {
            let conn = sign_up(&remote, addr, &usernames[me]).await?;
            wait_for_peers().await;
            let mut p2p = connect(&conn, &usernames[1 - me], udp).await?;
            resumable(&p2p, me).await;
            let cell = p2p.channel.p2p_path_cell();
            let control = p2p.channel.path_control();
            let datagrams = Datagrams {
                first: p2p.udp_channel_rx.take(),
                later: p2p.channel.take_restored_udp().expect("a P2P channel"),
            };
            let (tx, rx) = settle(p2p, me).await?;
            wait_for_peers().await;
            let end = End {
                me,
                remote: remote.clone(),
                conn,
                tx,
                rx,
                cell,
                state,
                clock: own_clock,
                server_clock,
                proxy,
                usernames,
                resumes,
                control,
                datagrams,
            };
            body(end).await?;
            wait_for_peers().await;
            remote.shutdown().await
        });
        clients.push(peer_node(me, kernel, clock, edit));
    }
    drive(server, clients).await;
}

/// Peer `me`'s node on `clock`, running `kernel`: its own KEX identity, the conservative direct
/// path, and managed links under the test policy as `edit` leaves it.
pub(super) fn peer_node(
    me: usize,
    kernel: impl NetKernel<StackedRatchet> + 'static,
    clock: Arc<ManualClock>,
    edit: fn(&mut LinkPolicy),
) -> LocalBoxFuture<'static, Result<(), NetworkError>> {
    let mut builder = node_builder();
    let key = crate::kex_identity::Key::new(me as u8 + 1);
    let port: P2pKexIdentities = Arc::new(crate::kex_identity::Store::new(key));
    let _ = builder
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_link_manager(peer_links(clock, edit))
        .with_p2p_kex_identity(port)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level());
    let client = builder.build(kernel).unwrap();
    Box::pin(async move { client.await.map(|_| ()) })
}

/// Runs every peer's node beside the server until all end, each as it should.
pub(super) async fn drive<O, E>(
    server: impl std::future::Future<Output = Result<O, E>>,
    clients: futures::stream::FuturesUnordered<LocalBoxFuture<'static, Result<(), NetworkError>>>,
) {
    let clients = async move {
        use futures::TryStreamExt;
        clients.try_collect::<()>().await
    };
    // A hang guard for the whole run, not a latency assertion.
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

/// A peer's links on `clock`, under the test policy as `edit` leaves it.
fn peer_links(clock: Arc<ManualClock>, edit: fn(&mut LinkPolicy)) -> LinkManagerMode {
    let mut policy = citadel_sdk::test_common::localhost_link_policy();
    edit(&mut policy);
    LinkManagerMode::Managed(ManagedLinks::new(clock, policy).expect("a valid test policy"))
}
