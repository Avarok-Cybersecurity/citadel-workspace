//! The loop's decisions, against the workspace server's words as they arrive.

use super::*;
use crate::kernel::vpn::standings::OfferedTo;
use crate::kernel::vpn::unattended::answer::Acceptance;
use citadel_internal_service_types::PeerRegisterNotification;
use citadel_sdk::prelude::default_session_security_settings;
use citadel_sdk::vpn::citadel_vpn::{ServerSays, Standing, Word};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;

const ME: u64 = 1;
const PEER: u64 = 7;

fn register_from(peer: u64) -> InternalServiceResponse {
    InternalServiceResponse::PeerRegisterNotification(PeerRegisterNotification {
        cid: ME,
        peer_cid: peer,
        peer_username: format!("user{peer}"),
        request_id: None,
    })
}

struct Loop {
    who: Who,
    standings: Standings,
    offering: Offering,
    tx: UnboundedSender<InternalServiceRequest>,
    rx: UnboundedReceiver<InternalServiceRequest>,
    /// The last question the server heard.
    round: u64,
}

impl Loop {
    fn of(who: Who) -> Self {
        let standings = Standings::default();
        standings.offer_to(who.offered(), Default::default());
        let round = standings.asking();
        let (tx, rx) = unbounded_channel();
        Self {
            who,
            standings,
            offering: Offering::default(),
            tx,
            rx,
            round,
        }
    }

    fn hears(&mut self, note: &InternalServiceResponse) -> Option<InternalServiceRequest> {
        let me = (ME, default_session_security_settings());
        let on = (&self.standings, &self.offering);
        on_note(note, me, &mut self.who, on, &self.tx)
    }

    fn server_says(&self, word: Word) {
        self.standings.heard(&ServerSays {
            entitled: Default::default(),
            heard: self.round,
            confirmed: [(PEER, word)].into(),
        });
    }

    async fn decided(&mut self) -> InternalServiceRequest {
        tokio::time::timeout(Duration::from_secs(10), self.rx.recv())
            .await
            .expect("decided in time")
            .expect("open")
    }
}

/// 07 §7.10: a peer is accepted on the server's yes, with nobody clicking.
#[tokio::test]
async fn a_peer_is_accepted_on_the_servers_yes() {
    let mut on = Loop::of(Who::Workspace);
    assert!(on.hears(&register_from(PEER)).is_none());
    on.server_says(Word::Yes { in_rooms: false });
    assert!(matches!(
        on.decided().await,
        InternalServiceRequest::PeerRegister { peer_cid: PEER, .. }
    ));
}

#[tokio::test]
async fn a_peer_the_server_says_no_to_is_declined() {
    let mut on = Loop::of(Who::Workspace);
    let _ = on.hears(&register_from(PEER));
    on.server_says(Word::No);
    assert!(matches!(
        on.decided().await,
        InternalServiceRequest::PeerRegisterRespond { accept: false, .. }
    ));
}

/// One the server says nothing of never asked to be confirmed: declined once the wait is over.
#[tokio::test]
async fn a_peer_the_server_never_names_is_declined() {
    let mut on = Loop::of(Who::Workspace);
    let _ = on.hears(&register_from(PEER));
    assert!(matches!(
        on.decided().await,
        InternalServiceRequest::PeerRegisterRespond { accept: false, .. }
    ));
}

/// A peer the file names is a peer at once; the exit serves it on the server's yes alone.
#[tokio::test]
async fn a_named_peer_is_registered_at_once_and_served_on_the_servers_yes() {
    let name = format!("user{PEER}");
    let mut on = Loop::of(Who::Named(Acceptance::new(&[name])));
    let reply = on.hears(&register_from(PEER));
    assert!(matches!(
        reply,
        Some(InternalServiceRequest::PeerRegister { peer_cid: PEER, .. })
    ));
    assert_eq!(on.who.offered(), OfferedTo::Chosen([PEER].into()));
    assert_eq!(on.standings.standing(PEER), Some(Standing::CouldNotCheck));
    on.server_says(Word::Yes { in_rooms: false });
    assert_eq!(on.standings.standing(PEER), Some(Standing::Served));
    on.server_says(Word::No);
    assert_eq!(on.standings.standing(PEER), Some(Standing::NotForYou));
}

/// The server is only late: the peer is told so, which its tunnel tries again after, never that
/// the exit is not for it, which would end its tunnel for good.
#[tokio::test]
async fn an_arrived_peer_the_server_is_late_about_is_told_it_could_not_be_checked() {
    let on = Loop::of(Who::Workspace);
    let stands = on.standings.on_arrival(PEER).await;
    assert_eq!(stands, Standing::CouldNotCheck);
}
