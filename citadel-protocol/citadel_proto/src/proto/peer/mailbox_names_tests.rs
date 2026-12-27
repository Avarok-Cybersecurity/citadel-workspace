//! A registration held for a peer that was away is delivered under the username the server
//! records for its sender, whatever name it was held with. Driven through a real in-memory
//! account backend.

use super::tests::{backend, Manager};
use super::{mail_from, take, TakenMail};
use crate::proto::peer::peer_layer::{
    MailboxTransfer, PeerConnectionType, PeerResponse, PeerSignal,
};
use citadel_io::tokio;

/// The name `backend` registers its sender under.
const RECORDED: &str = "sender";
const HELD_WITH: &str = "a name it was held with";

fn held(sender: u64, target: u64, response: Option<PeerResponse>) -> PeerSignal {
    PeerSignal::PostRegister {
        peer_conn_type: PeerConnectionType::LocalGroupPeer {
            session_cid: sender,
            peer_cid: target,
        },
        inviter_username: HELD_WITH.to_string(),
        invitee_username: None,
        ticket_opt: None,
        invitee_response: response,
    }
}

/// The names of the one registration `target` is handed: beside it, and accepted as.
async fn delivered(manager: &Manager, target: u64) -> (String, Option<String>) {
    let taken = take(manager.get_persistence_handler(), target)
        .await
        .unwrap();
    let Some(TakenMail {
        transfer: MailboxTransfer::Signals(mut signals),
        ..
    }) = taken
    else {
        panic!("nothing was held");
    };
    assert_eq!(signals.len(), 1, "{signals:?}");
    match signals.remove(0) {
        PeerSignal::PostRegister {
            inviter_username,
            invitee_response,
            ..
        } => {
            let accepted_as = match invitee_response {
                Some(PeerResponse::Accept(name)) => name,
                _ => None,
            };
            (inviter_username, accepted_as)
        }
        other => panic!("unexpected {other:?}"),
    }
}

#[tokio::test]
async fn a_held_request_is_delivered_under_its_senders_recorded_name() {
    let (manager, target, sender, _) = backend().await;
    let pers = manager.get_persistence_handler();
    mail_from(pers, target, sender, held(sender, target, None))
        .await
        .unwrap();
    assert_eq!(
        delivered(&manager, target).await,
        (RECORDED.to_string(), None)
    );
}

#[tokio::test]
async fn a_held_acceptance_is_delivered_under_its_senders_recorded_name() {
    let (manager, target, sender, _) = backend().await;
    let pers = manager.get_persistence_handler();
    let accepted = PeerResponse::Accept(Some(HELD_WITH.to_string()));
    mail_from(pers, target, sender, held(sender, target, Some(accepted)))
        .await
        .unwrap();
    assert_eq!(
        delivered(&manager, target).await,
        (RECORDED.to_string(), Some(RECORDED.to_string()))
    );
}
