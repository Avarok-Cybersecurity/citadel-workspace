//! The acceptor's half of a connection with TURN: the relay its window gives its agent, and what
//! each end of a connection the agent answered reports.

use crate::turn_harness::next_matching;
use crate::{settled_path, PeerReturnHandle};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, P2pPathReport, PeerTurnConfig,
};
use citadel_sdk::prelude::*;
use std::time::Duration;
use uuid::Uuid;

/// `agents[1]`'s window gives its agent `turn`, as a window does on every connect and accept of the
/// session. The agent answers a contact's offer itself, with the relay its window last gave, so
/// this comes before the dial; an accept sent after the offer finds it already answered.
pub async fn acceptors_window_gives(agents: &mut [PeerReturnHandle], turn: &PeerTurnConfig) {
    let peer_cid = agents[0].2;
    let (tx, rx, cid) = &mut agents[1];
    let request = Uuid::new_v4();
    tx.send(InternalServiceRequest::PeerConnectAccept {
        request_id: request,
        cid: *cid,
        peer_cid,
        accept: true,
        udp_mode: UdpMode::Enabled,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        peer_session_password: None,
        turn: Some(turn.clone()),
    })
    .unwrap();
    // No offer waits, so the accept itself is refused; the relay it carried is kept.
    next_matching(rx, "the refused early accept", |r| match r {
        InternalServiceResponse::PeerConnectAcceptFailure(f) if f.request_id == Some(request) => {
            Some(())
        }
        _ => None,
    })
    .await;
}

/// What each side of an accepted connection reported.
#[derive(Debug)]
pub struct AcceptOutcome {
    /// The initiator's `PeerConnectSuccess.path`, or its `PeerConnectFailure` message.
    pub initiator: Result<P2pPathReport, String>,
    /// The acceptor's `PeerConnectSuccess.path` (sent when its channel is created), if any.
    pub acceptor: Option<P2pPathReport>,
}

/// The browser's shape: A's window sends PeerConnect with `turn_a`, and B's agent answers it, with
/// the relay B's window gave it (`turn_b`), if any.
pub async fn connect_by_accept(
    agents: &mut [PeerReturnHandle],
    turn_a: Option<PeerTurnConfig>,
    turn_b: Option<PeerTurnConfig>,
) -> AcceptOutcome {
    if let Some(turn) = &turn_b {
        acceptors_window_gives(agents, turn).await;
    }
    let (a, b) = agents.split_at_mut(1);
    let ((tx_a, rx_a, cid_a), (_, rx_b, cid_b)) = (&mut a[0], &mut b[0]);
    let (cid_a, cid_b) = (*cid_a, *cid_b);
    tx_a.send(InternalServiceRequest::PeerConnect {
        request_id: Uuid::new_v4(),
        cid: cid_a,
        peer_cid: cid_b,
        udp_mode: UdpMode::Enabled,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        peer_session_password: None,
        turn: turn_a,
    })
    .unwrap();
    let answered_by_agent = next_matching(rx_b, "PeerConnectNotification", |r| match r {
        InternalServiceResponse::PeerConnectNotification(n) if n.peer_cid == cid_a => {
            Some(n.answered_by_agent)
        }
        _ => None,
    })
    .await;
    assert!(answered_by_agent, "the offer was left to B's window");

    // The channel is delivered as soon as it works over the relay; the path then settles in the
    // background (the SDK bounds the whole connect at 60s).
    let initiator = tokio::time::timeout(Duration::from_secs(90), async {
        loop {
            match rx_a.recv().await.expect("service channel closed") {
                InternalServiceResponse::PeerConnectSuccess(s) => {
                    return Ok(settled_path(rx_a, cid_a, cid_b, (s.path, s.upgrading)).await)
                }
                InternalServiceResponse::PeerConnectFailure(f) => return Err(f.message),
                _ => continue,
            }
        }
    })
    .await
    .expect("the initiator's PeerConnect was never answered");

    let mut outcome = AcceptOutcome {
        initiator,
        acceptor: None,
    };
    // The acceptor's channel arrives at once over the relay; its path settles in the background.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(90);
    while outcome.acceptor.is_none() {
        match tokio::time::timeout_at(deadline, rx_b.recv()).await {
            Ok(Some(InternalServiceResponse::PeerConnectSuccess(s))) => {
                assert_eq!(s.peer_cid, cid_a);
                outcome.acceptor =
                    Some(settled_path(rx_b, cid_b, cid_a, (s.path, s.upgrading)).await);
            }
            Ok(Some(_)) => continue,
            Ok(None) => panic!("service channel closed"),
            Err(_) => break,
        }
    }
    outcome
}
