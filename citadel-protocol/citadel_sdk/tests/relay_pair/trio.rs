//! Three signed peers for the tests of a resume that reaches a node it was not meant for (reattach
//! v3, P2P.md §6.3, §8): peer 0 links with peer 1 and with peer 2, which do not link with each
//! other, so peer 2 holds a parked link with the resumer beside the one the resume names. Built
//! as the pair in [`super::park`] is, from its parts; peer 0 reaches the server through the
//! [`KillableProxy`].

use super::park::{connect, drive, peer_node, resumable, settle, sign_up};
use crate::common::link_kill::KillableProxy;
use crate::common::{NodeState, ReconnectionTestKernel};
use citadel_sdk::prelude::*;
use citadel_sdk::test_common::{server_on, wait_for_peers, ManualClock, TestBarrier};
use futures::future::BoxFuture;
use std::sync::Arc;
use uuid::Uuid;

/// One of a node's links, settled.
pub struct Linked {
    /// The index of the peer at its other end.
    pub peer: usize,
    pub peer_cid: u64,
    pub tx: PeerChannelSendHalf<StackedRatchet>,
    pub rx: PeerChannelRecvHalf<StackedRatchet>,
    pub cell: P2pPathCell,
}

/// One node of the three, as its body gets it.
pub struct TrioEnd {
    pub me: usize,
    pub remote: NodeRemote<StackedRatchet>,
    pub conn: CitadelClientServerConnection<StackedRatchet>,
    /// Peer 0's two links; one, with peer 0, for each of the others.
    pub links: Vec<Linked>,
    pub state: Arc<NodeState>,
    pub clock: Arc<ManualClock>,
    pub server_clock: Arc<ManualClock>,
    /// Peer 0's path to the server.
    pub proxy: KillableProxy,
    pub usernames: [String; 3],
}

pub type TrioBody =
    Arc<dyn Fn(TrioEnd) -> BoxFuture<'static, Result<(), NetworkError>> + Send + Sync>;

/// Peer 0 links with `other` while the remaining node waits; each link is settled as the pair's
/// is, peer 0 leading its rekey. Every node passes the same barriers.
async fn link_in_turn(
    conn: &CitadelClientServerConnection<StackedRatchet>,
    me: usize,
    other: usize,
    usernames: &[String; 3],
) -> Result<Option<Linked>, NetworkError> {
    let linked = if me == 0 || me == other {
        let peer = if me == 0 { other } else { 0 };
        let p2p = connect(conn, &usernames[peer], UdpMode::Disabled).await?;
        resumable(&p2p, me).await;
        let cell = p2p.channel.p2p_path_cell();
        let peer_cid = p2p.channel.get_peer_cid();
        let (tx, rx) = settle(p2p, usize::from(me != 0)).await?;
        Some(Linked {
            peer,
            peer_cid,
            tx,
            rx,
            cell,
        })
    } else {
        // The barrier `settle` passes.
        wait_for_peers().await;
        None
    };
    wait_for_peers().await;
    Ok(linked)
}

/// Runs the three: each registers and signs in, peer 0 links with peer 1, then with peer 2, each
/// link resuming by proof, then each runs `body`.
pub async fn run_trio(body: TrioBody) {
    citadel_logging::setup_log();
    TestBarrier::setup(3);
    let server_clock = ManualClock::new();
    let (server, server_addr) = server_on::<StackedRatchet>(server_clock.clone());
    let proxy = KillableProxy::start(server_addr).await;
    let id = &Uuid::new_v4().to_string()[..8];
    let usernames = [
        format!("tra_{id}"),
        format!("trb_{id}"),
        format!("trc_{id}"),
    ];
    let clients = futures::stream::FuturesUnordered::new();
    for me in 0..3 {
        let clock = ManualClock::new();
        let addr = if me == 0 { proxy.addr } else { server_addr };
        let (body, proxy, usernames) = (body.clone(), proxy.clone(), usernames.clone());
        let (server_clock, own_clock) = (server_clock.clone(), clock.clone());
        let state = Arc::new(NodeState::default());
        let kernel = ReconnectionTestKernel::new(state, move |remote, state| async move {
            let conn = sign_up(&remote, addr, &usernames[me]).await?;
            wait_for_peers().await;
            let mut links = Vec::new();
            for other in [1, 2] {
                links.extend(link_in_turn(&conn, me, other, &usernames).await?);
            }
            let end = TrioEnd {
                me,
                remote: remote.clone(),
                conn,
                links,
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
        clients.push(peer_node(me, kernel, clock, |_| {}));
    }
    drive(server, clients).await;
}
