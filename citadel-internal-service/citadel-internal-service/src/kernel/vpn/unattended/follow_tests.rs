//! The loop's decisions on a workspace audience, against the server's verdicts as they arrive.

use super::*;
use crate::kernel::vpn::startup::WorkspaceChecks;
use crate::kernel::vpn::unattended::audience::stands_on_arrival;
use crate::kernel::vpn::unattended::held::Held;
use citadel_internal_service_types::PeerRegisterNotification;
use citadel_sdk::prelude::default_session_security_settings;
use citadel_sdk::vpn::citadel_vpn::{Standing, Verdicts};
use tokio::sync::mpsc::UnboundedReceiver;

const ME: u64 = 1;
const PEER: u64 = 7;
const CHECKS: WorkspaceChecks = WorkspaceChecks {
    restate_every: Duration::from_secs(300),
};

fn register_from(peer: u64) -> InternalServiceResponse {
    InternalServiceResponse::PeerRegisterNotification(PeerRegisterNotification {
        cid: ME,
        peer_cid: peer,
        peer_username: format!("user{peer}"),
        request_id: None,
    })
}

type Decisions = (
    UnboundedSender<InternalServiceRequest>,
    UnboundedReceiver<InternalServiceRequest>,
);

fn workspace() -> (Arc<Mutex<Who>>, Offering, Decisions) {
    let who = Arc::new(Mutex::new(Who::Workspace(Held::new(CHECKS))));
    (who, Offering::default(), unbounded_channel())
}

fn hear(who: &Mutex<Who>, verdicts: Verdicts) {
    if let Who::Workspace(held) = &mut *who.lock() {
        held.heard(&verdicts, now_ms());
    }
}

async fn decided(rx: &mut UnboundedReceiver<InternalServiceRequest>) -> InternalServiceRequest {
    tokio::time::timeout(Duration::from_secs(10), rx.recv())
        .await
        .expect("decided in time")
        .expect("open")
}

/// 07 §7.10: a peer is accepted on the server's yes, with nobody clicking; it is named to the
/// server the moment it asks.
#[tokio::test]
async fn a_peer_is_accepted_on_the_servers_yes() {
    let (who, offering, (tx, mut rx)) = workspace();
    let settings = default_session_security_settings();
    assert!(on_note(&register_from(PEER), (ME, settings), &who, &offering, &tx).is_none());
    assert_eq!(who.lock().asks(), Some(vec![PEER]), "named to the server");
    hear(&who, Verdicts::Each([(PEER, true)].into()));
    assert!(matches!(
        decided(&mut rx).await,
        InternalServiceRequest::PeerRegister { peer_cid: PEER, .. }
    ));
}

#[tokio::test]
async fn a_peer_the_server_says_no_to_is_declined() {
    let (who, offering, (tx, mut rx)) = workspace();
    let settings = default_session_security_settings();
    let _ = on_note(&register_from(PEER), (ME, settings), &who, &offering, &tx);
    hear(&who, Verdicts::Each([(PEER, false)].into()));
    assert!(matches!(
        decided(&mut rx).await,
        InternalServiceRequest::PeerRegisterRespond { accept: false, .. }
    ));
}

/// No answer within the first wait is a refusal.
#[tokio::test]
async fn a_first_ask_the_server_never_answers_is_declined() {
    let (who, offering, (tx, mut rx)) = workspace();
    let settings = default_session_security_settings();
    let _ = on_note(&register_from(PEER), (ME, settings), &who, &offering, &tx);
    assert!(matches!(
        decided(&mut rx).await,
        InternalServiceRequest::PeerRegisterRespond { accept: false, .. }
    ));
}

#[tokio::test]
async fn a_peer_whose_channel_ends_is_no_longer_named() {
    let (who, offering, (tx, _rx)) = workspace();
    let settings = default_session_security_settings();
    let _ = on_note(&register_from(PEER), (ME, settings), &who, &offering, &tx);
    let gone = InternalServiceResponse::DisconnectNotification(DisconnectNotification {
        cid: ME,
        peer_cid: Some(PEER),
        request_id: None,
        ended_locally: None,
    });
    assert!(on_note(&gone, (ME, settings), &who, &offering, &tx).is_none());
    assert_eq!(who.lock().asks(), Some(vec![]));
}

/// A connection this agent dialled again brings no ask: its arrival names the peer, wakes the
/// loop that tells the server, and the peer is served on the yes that follows.
#[tokio::test]
async fn an_arrived_peer_nobody_asked_for_is_named_and_offering_on_the_servers_yes() {
    let (who, _offering, _) = workspace();
    let named = Arc::new(Notify::new());
    let (w, n) = (who.clone(), named.clone());
    let serves = tokio::spawn(async move { stands_on_arrival(&w, &n, PEER).await });
    tokio::time::timeout(Duration::from_secs(1), named.notified())
        .await
        .expect("the loop is woken");
    assert_eq!(who.lock().asks(), Some(vec![PEER]), "named to the server");
    hear(&who, Verdicts::Each([(PEER, true)].into()));
    assert_eq!(serves.await.unwrap(), Standing::Served);
}

#[tokio::test]
async fn an_arrived_peer_the_server_says_no_to_is_not_offering() {
    let (who, _offering, _) = workspace();
    let named = Notify::new();
    let no = async {
        named.notified().await;
        hear(&who, Verdicts::Each([(PEER, false)].into()));
    };
    let (serves, ()) = tokio::join!(stands_on_arrival(&who, &named, PEER), no);
    assert_eq!(serves, Standing::NotForYou);
}

/// The server is only late: the peer is told so, which its tunnel tries again after, never that
/// the exit is not for it, which would end its tunnel for good.
#[tokio::test]
async fn an_arrived_peer_the_server_is_late_about_is_told_it_could_not_be_checked() {
    let (who, _offering, _) = workspace();
    let serves = stands_on_arrival(&who, &Notify::new(), PEER).await;
    assert_eq!(serves, Standing::CouldNotCheck);
}
