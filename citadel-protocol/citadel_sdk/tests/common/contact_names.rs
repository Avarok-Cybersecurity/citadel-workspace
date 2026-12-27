//! Shared scaffolding for the tests of the names contact requests and their answers carry: one
//! client node holding two registered accounts against one server, and the registration signals
//! each of its sessions is delivered.

use super::group::{Events, GroupTestKernel};
use super::pq::{server, username, PASSWORD};
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use std::future::Future;
use std::net::SocketAddr;
use std::time::Duration;

pub const WITHIN: Duration = Duration::from_secs(20);
/// A name no account here is recorded under.
pub const WRITTEN: &str = "a name its sender wrote";

/// One client node, and the two accounts it has registered at the server.
pub struct Pair {
    pub remote: NodeRemote<StackedRatchet>,
    pub events: Events,
    pub addr: SocketAddr,
    pub asker: String,
    pub asked: String,
}

/// A registration signal as a session was delivered it.
pub struct Delivered {
    /// The name beside the request or answer.
    pub name: String,
    /// The name inside an acceptance.
    pub accepted_as: Option<String>,
    pub ticket: Option<Ticket>,
    pub signal: PeerSignal,
}

/// The next registration signal delivered to any session here, and the session it was for.
pub async fn next_delivery(events: &mut Events) -> (u64, Delivered) {
    tokio::time::timeout(WITHIN, async {
        loop {
            let NodeResult::PeerEvent(PeerEvent {
                event, session_cid, ..
            }) = events.recv().await.expect("the event stream ended")
            else {
                continue;
            };
            if let PeerSignal::PostRegister {
                inviter_username,
                invitee_response,
                ticket_opt,
                ..
            } = &event
            {
                let accepted_as = match invitee_response {
                    Some(PeerResponse::Accept(name)) => name.clone(),
                    _ => None,
                };
                let delivered = Delivered {
                    name: inviter_username.clone(),
                    accepted_as,
                    ticket: *ticket_opt,
                    signal: event,
                };
                return (session_cid, delivered);
            }
        }
    })
    .await
    .expect("no registration signal arrived")
}

/// The next registration signal delivered to `session_cid`; those for other sessions are passed
/// over.
pub async fn next_registration(events: &mut Events, session_cid: u64) -> Delivered {
    loop {
        let (delivered_to, delivered) = next_delivery(events).await;
        if delivered_to == session_cid {
            return delivered;
        }
    }
}

/// A registration signal from `from` to `to` that carries `name`: a request, or with `answer`
/// the answer to the request that ticket belongs to.
pub fn registration(
    (from, to): (u64, u64),
    name: &str,
    answer: Option<(Ticket, PeerResponse)>,
) -> NodeRequest {
    let (ticket_opt, invitee_response) = match answer {
        Some((ticket, response)) => (Some(ticket), Some(response)),
        None => (None, None),
    };
    NodeRequest::PeerCommand(PeerCommand {
        session_cid: from,
        command: PeerSignal::PostRegister {
            peer_conn_type: PeerConnectionType::LocalGroupPeer {
                session_cid: from,
                peer_cid: to,
            },
            inviter_username: name.to_string(),
            invitee_username: None,
            ticket_opt,
            invitee_response,
        },
    })
}

/// The name `session_cid`'s node keeps for its peer `peer_cid`.
pub async fn kept_name(
    remote: &NodeRemote<StackedRatchet>,
    session_cid: u64,
    peer_cid: u64,
) -> Result<Option<String>, NetworkError> {
    let kept = remote
        .account_manager()
        .get_persistence_handler()
        .get_hyperlan_peer_by_cid(session_cid, peer_cid)
        .await?;
    Ok(kept.and_then(|peer| peer.username))
}

/// Runs `scenario` on a client node that has registered two accounts at a fresh server.
pub async fn with_two_accounts<F, Fut>(scenario: F)
where
    F: FnOnce(Pair) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<(), NetworkError>> + Send + 'static,
{
    citadel_logging::setup_log();
    let (server, addr, _slot) = server(Default::default(), None, None);
    let (asker, asked) = (username("asker"), username("asked"));
    let client = citadel_sdk::test_common::node_builder()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .build(GroupTestKernel::new(
            move |remote: NodeRemote<StackedRatchet>, events: Events| async move {
                for user in [&asker, &asked] {
                    let cert = CertVerification::SelfSignedAccepted;
                    remote
                        .register_with_defaults(addr, user, user, PASSWORD, cert)
                        .await?;
                }
                let node = remote.clone();
                scenario(Pair {
                    remote,
                    events,
                    addr,
                    asker,
                    asked,
                })
                .await?;
                node.shutdown().await
            },
        ))
        .unwrap();

    tokio::select! {
        _ = server => panic!("the server ended first"),
        res = client => {
            let _ = res.unwrap();
        }
    }
}
