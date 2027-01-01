//! The agent keeps an account's links alive with no window open.
//!
//! Over the real SDK: two agents on one in-process server. `a` reaches it through a
//! `Proxy`, so its link can be cut or can die silently, and is supervised by the policy the
//! shipped agent runs. `b` is hosted, answers for its account, and does not supervise: it is
//! the peer the supervised agent has to find again by itself.

use crate::reconnect;
use crate::supervised;
use crate::support;

use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, RetryTarget, SupervisorState,
};
use std::error::Error;
use std::time::{Duration, Instant};
use supervised::{connect_peers, delivered_to, interest, pair, peer_connect};
use support::expect;
use uuid::Uuid;

/// The point of the supervisor: a path that dies without a word is noticed in seconds, where
/// the protocol keep-alive takes 45 minutes.
const SILENT_DEATH_BUDGET: Duration = Duration::from_secs(30);

/// Longer than the losing one of two dials takes to be answered.
const SETTLES_IN: Duration = Duration::from_secs(10);

/// A path that dies silently is noticed, and the protocol heals it over a new path
/// (`repath_session`): the same session, never signed in again, then the peer's messages flow.
#[tokio::test(flavor = "multi_thread")]
async fn a_silent_dead_path_is_replaced_and_the_peers_come_back() -> Result<(), Box<dyn Error>> {
    let mut phases = Phases::new();
    let mut pair = pair(Some(AGENT_SUPERVISOR), None).await?;
    phases.mark("two agents signed in");
    connect_peers(&mut pair).await?;
    phases.mark("peers connected");
    let started = Instant::now();
    pair.proxy.stall();
    let mut told = Vec::new();
    tokio::time::timeout(
        SILENT_DEATH_BUDGET + RECOVERY_BUDGET,
        expect(&mut pair.a.stream, |response| match response {
            // The heal's end, as the protocol reports it (responses/link_heal.rs).
            InternalServiceResponse::SupervisorNotification(n)
                if n.retrying == Some(RetryTarget::ServerLink)
                    && n.state == SupervisorState::Healed =>
            {
                Some(n.cid)
            }
            InternalServiceResponse::SupervisorNotification(n) => {
                told.push((n.peer_cid, n.state));
                None
            }
            InternalServiceResponse::ServerReconnected(r) => {
                panic!("the session was signed in again instead of healed: {r:?}")
            }
            _ => None,
        }),
    )
    .await
    .map_err(|_| phases.failed(&format!("the dead path was not replaced; told {told:?}")))??;
    phases.mark("dead path healed");
    eprintln!("replaced after {:?}", started.elapsed());
    // The session itself looks for its server when a route to a peer is lost, and may be back
    // before the supervisor's probes are missed: then there was nothing to tell. An attempt of its
    // own that failed is told as `Degraded`.
    assert!(
        told.first().is_none_or(|(peer, state)| peer.is_none()
            && matches!(state, SupervisorState::Healing | SupervisorState::Degraded)),
        "the windows are told of the server link first: {told:?}"
    );
    let peers = reconnect::list_peers(&mut pair.a.sink, &mut pair.a.stream, pair.a.cid).await?;
    assert!(
        matches!(peers, InternalServiceResponse::ListAllPeersResponse(_)),
        "the same session carries traffic again: {peers:?}"
    );
    phases.mark("the same session listed its peers");
    let cid_a = pair.a.cid;
    tokio::time::timeout(
        REDIAL_BUDGET,
        delivered_to(&mut pair.b, cid_a, "after the path died"),
    )
    .await
    .map_err(|_| phases.failed("the peer was not redialled, or its message not delivered"))??;
    phases.mark("redialled and delivered");
    Ok(())
}

/// Each phase's end, from the test's start, printed as it is reached and repeated in a
/// failure, so a timeout names the phase that stalled (nextest prints output only at the end,
/// so its log's timestamps are not these).
struct Phases {
    started: Instant,
    reached: Vec<(&'static str, Duration)>,
}

impl Phases {
    fn new() -> Self {
        Self {
            started: Instant::now(),
            reached: Vec::new(),
        }
    }

    fn mark(&mut self, phase: &'static str) {
        let at = self.started.elapsed();
        eprintln!("[phase] {phase} at {at:?}");
        self.reached.push((phase, at));
    }

    fn failed(&self, why: &str) -> String {
        format!(
            "{why} after {:?}; phases reached: {:?}",
            self.started.elapsed(),
            self.reached
        )
    }
}

/// A reconnect and the redial that follows, once the dead path is noticed.
const RECOVERY_BUDGET: Duration = Duration::from_secs(30);

/// How long the agent has to find the peer again and the queue to drain: a reconnect and a
/// dial, not a keep-alive.
const REDIAL_BUDGET: Duration = Duration::from_secs(30);

#[tokio::test(flavor = "multi_thread")]
async fn a_severed_link_with_no_window_open_is_redialled_and_the_backlog_arrives(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Some(AGENT_SUPERVISOR), None).await?;
    connect_peers(&mut pair).await?;
    // Every window of `a` closes; its session stays signed in.
    let cid_a = pair.a.cid;
    drop(pair.a);
    pair.proxy.sever();
    tokio::time::timeout(
        REDIAL_BUDGET,
        delivered_to(&mut pair.b, cid_a, "while you were away"),
    )
    .await
    .map_err(|_| format!("nothing reached `a` within {REDIAL_BUDGET:?}: nobody redialled"))??;
    Ok(())
}

/// A connection that ends mid-conversation is redialled, and what is sent while it is down
/// arrives. Parent CI on PR #358: the end of a crossed dial's channel was reported before the
/// agent stored it, the dead channel stayed in the session's peers, and the supervisor never
/// heard it was lost ("upgrade refused: no live connection"); ILM held every message for
/// "0 connected peers" for the rest of the run. The end of the read stream is now an end of
/// the connection in its own right (requests/peer/peer_read.rs).
#[tokio::test(flavor = "multi_thread")]
async fn a_peer_connection_that_ends_is_redialled_and_delivers_what_was_held(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Some(AGENT_SUPERVISOR), None).await?;
    connect_peers(&mut pair).await?;
    let (a, b) = (pair.a.cid, pair.b.cid);
    common::send(
        &mut pair.b.sink,
        InternalServiceRequest::PeerDisconnect {
            request_id: Uuid::new_v4(),
            cid: b,
            peer_cid: a,
        },
    )
    .await?;
    expect(&mut pair.a.stream, |r| {
        matches!(r, InternalServiceResponse::DisconnectNotification(n) if n.peer_cid == Some(b))
            .then_some(())
    })
    .await?;
    tokio::time::timeout(
        REDIAL_BUDGET,
        delivered_to(&mut pair.a, b, "sent while the connection was down"),
    )
    .await
    .map_err(|_| format!("nothing reached `b` within {REDIAL_BUDGET:?}: nobody redialled"))??;
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn an_open_chat_makes_the_agent_dial_for_it() -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Some(AGENT_SUPERVISOR), None).await?;
    assert!(pair.a_caps.supervises_p2p, "a supervised agent says so");
    assert!(!pair.b_caps.supervises_p2p, "an unsupervised one does not");
    let (a, b) = (pair.a.cid, pair.b.cid);
    let request_id = Uuid::new_v4();
    common::send(&mut pair.a.sink, interest(a, b, request_id)).await?;
    expect(&mut pair.a.stream, |r| {
        matches!(&r, InternalServiceResponse::ConnectionManagementSuccess(s) if s.request_id == Some(request_id))
            .then_some(())
    })
    .await?;
    expect(&mut pair.a.stream, |r| {
        matches!(r, InternalServiceResponse::PeerConnectSuccess(s) if s.peer_cid == b).then_some(())
    })
    .await?;
    Ok(())
}

/// What wants a peer (an open chat, a VPN tunnel) has the agent dial it while a page may dial it
/// too: the two make one connection, reported once, and it stays up.
#[tokio::test(flavor = "multi_thread")]
async fn a_windows_dial_and_the_agents_own_make_one_connection() -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Some(AGENT_SUPERVISOR), None).await?;
    let (a, b) = (pair.a.cid, pair.b.cid);
    common::send(&mut pair.a.sink, interest(a, b, Uuid::new_v4())).await?;
    common::send(&mut pair.a.sink, peer_connect(a, b)).await?;
    let changed = |r| match r {
        InternalServiceResponse::PeerConnectSuccess(s) if s.peer_cid == b => Some("connected"),
        InternalServiceResponse::DisconnectNotification(n) if n.peer_cid == Some(b) => {
            Some("disconnected")
        }
        _ => None,
    };
    assert_eq!(expect(&mut pair.a.stream, changed).await?, "connected");
    let more = tokio::time::timeout(SETTLES_IN, expect(&mut pair.a.stream, changed)).await;
    assert!(more.is_err(), "then a second change: {more:?}");
    delivered_to(&mut pair.a, b, "over the one connection").await
}

#[tokio::test(flavor = "multi_thread")]
async fn an_unsupervised_agent_refuses_interest_so_the_window_dials_itself(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(None, None).await?;
    let (a, b) = (pair.a.cid, pair.b.cid);
    let request_id = Uuid::new_v4();
    common::send(&mut pair.a.sink, interest(a, b, request_id)).await?;
    expect(&mut pair.a.stream, |r| {
        matches!(&r, InternalServiceResponse::ConnectionManagementFailure(f) if f.request_id == Some(request_id))
            .then_some(())
    })
    .await
}
