//! A person who lends their computer's line from a window, and one more window of the same
//! account that only listens.

use super::person::{nobody_signed_in_to, signs_in, unread, Person, Window};
use super::{password, MemoryEgress};
use crate::vpn_members::WITHIN;
use citadel_internal_service_test_common::open_localhost_connection;
use citadel_internal_service_types::vpn_offer::{
    VpnOffer, VpnOfferFailure, VpnOfferState, VpnOfferView, VpnOfferedTo,
};
use citadel_internal_service_types::{
    AttachProof, ConfigCommand, InternalServiceRequest as Ask, InternalServiceResponse as Answer,
};
use std::net::SocketAddr;
use std::path::Path;
use tokio::time::timeout;
use uuid::Uuid;

/// `username`, who may lend the line of the computer that `store` is on, signed in at `server`.
pub async fn lender(
    store: &Path,
    server: SocketAddr,
    username: &str,
    line: &MemoryEgress,
) -> Person {
    let line = line.clone();
    let mut person = nobody_signed_in_to(store, move |agent| {
        agent.with_vpn_line(move || Box::new(line.clone()))
    })
    .await;
    signs_in(&mut person, server, username).await;
    person
}

/// The window sets the offer, and reads what it is answered.
pub async fn sets(
    person: &mut Person,
    enabled: bool,
    to: VpnOfferedTo,
) -> Result<VpnOfferView, VpnOfferFailure> {
    let offer = VpnOffer {
        enabled,
        to,
        ..VpnOffer::unchosen()
    };
    sets_offer(person, offer).await
}

/// As [`sets`], the whole of it.
pub async fn sets_offer(
    person: &mut Person,
    offer: VpnOffer,
) -> Result<VpnOfferView, VpnOfferFailure> {
    let id = Uuid::new_v4();
    person.asks(Ask::SetVpnOffer {
        request_id: id,
        cid: person.cid,
        offer,
    });
    person
        .answer(|answer| match answer {
            Answer::VpnOffer(view) if view.request_id == Some(id) => Some(Ok(view)),
            Answer::VpnOfferFailure(no) if no.request_id == Some(id) => Some(Err(no)),
            _ => None,
        })
        .await
}

/// A window of the same account that asks for nothing about the offer.
pub struct Listens(Window);

impl Listens {
    pub async fn beside(person: &Person, username: &str) -> Self {
        let mut window = open_localhost_connection(person.addr).await.unwrap();
        let joins = Ask::ConnectionManagement {
            request_id: Uuid::new_v4(),
            management_command: ConfigCommand::AttachSession {
                session_cid: person.cid,
                proof: AttachProof::Password(password(username)),
                security_key: false,
            },
        };
        window.0.send(joins).unwrap();
        let joined = async {
            loop {
                match window.1.recv().await.expect("the window stays open") {
                    Answer::SessionAttached(_) => return,
                    Answer::ConnectionManagementFailure(why) => panic!("not joined: {why:?}"),
                    _ => {}
                }
            }
        };
        timeout(WITHIN, joined).await.expect("joined");
        Self(window)
    }

    /// Everything it was told since it joined and did not read, as text.
    pub fn heard(&mut self) -> String {
        unread(&mut self.0)
    }

    /// The next offer it is told of.
    pub async fn told(&mut self) -> VpnOfferView {
        let told = async {
            loop {
                let next = self.0 .1.recv().await.expect("the window stays open");
                if let Answer::VpnOfferNotification(view) = next {
                    return view;
                }
            }
        };
        timeout(WITHIN, told).await.expect("told of the offer")
    }

    /// The first offer it is told of that is not in `state`.
    pub async fn told_other_than(&mut self, state: VpnOfferState) -> VpnOfferView {
        loop {
            let view = self.told().await;
            if view.state != state {
                return view;
            }
        }
    }
}
