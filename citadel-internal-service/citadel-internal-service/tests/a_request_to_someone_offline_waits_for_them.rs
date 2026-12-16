//! Someone asked to connect while they are signed out finds the request when they sign in, and can
//! accept it, end to end over the real SDK. Alice asks Bob twice while he is away, as her app does
//! while nobody answers, and he is shown one request. He accepts as the UI does, by asking back:
//! at once when Alice is there, and just as well when she has signed out meanwhile, in which case
//! she finds him among her peers when she returns, or is told if she is back already. A window
//! opened after the request arrived is told of it too, and nobody is told of one that was answered.
//!
//! Controls: let a request go at sign-in (responses/mailbox_delivery.rs) -> Bob hears nothing; hold
//! every repeat (mailbox.rs `mail_from`) -> Bob is asked twice; do not keep that Alice asked
//! (standing_requests.rs `keep`) -> accepting her after she left is never answered; tell a claiming
//! window nothing (pending_requests.rs `tell`) -> the second window hears nothing; keep an accepted
//! request (pending_requests.rs `answered`) -> it is told of a request already accepted; take a late
//! acceptance for a request (responses/peer_event.rs) -> Alice is asked by him instead; route a
//! request to a session that is ending (citadel_proto session_manager.rs `route_signal_primary`)
//! -> Bob, asked just after he signed out, hears nothing.

use crate::agent_mailbox::end_at;
use crate::identity::p2p::End;
use crate::identity::{disconnect, open};
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    ConfigCommand, InternalServiceRequest, InternalServiceResponse,
};
use futures::StreamExt;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// Long enough for mail to be read after a sign-in, and for a claim's notices.
const SETTLE: Duration = Duration::from_secs(3);

async fn ask(from: &mut End, to: u64) -> Result<Uuid, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let ask = InternalServiceRequest::PeerRegister {
        request_id,
        cid: from.cid,
        peer_cid: to,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        connect_after_register: false,
        peer_session_password: None,
    };
    common::send(&mut from.sink, ask).await?;
    Ok(request_id)
}

/// Who `end` is told has asked to connect, until nothing more has arrived for a while.
async fn asked_by(end: &mut End) -> Result<Vec<(u64, String)>, Box<dyn Error>> {
    let mut asked = Vec::new();
    while let Ok(Some(response)) = tokio::time::timeout(SETTLE, end.stream.next()).await {
        match response {
            InternalServiceResponse::PeerRegisterNotification(n) if n.cid == end.cid => {
                asked.push((n.peer_cid, n.peer_username));
            }
            InternalServiceResponse::ConnectFailure(no) => return Err(no.message.into()),
            InternalServiceResponse::ConnectionManagementFailure(no) => {
                return Err(no.error.into())
            }
            _ => {}
        }
    }
    Ok(asked)
}

/// Signs `name` back in: who they are told asked for them. Read from the sign-in on, since a notice
/// can come before its answer.
async fn back(
    end: &mut End,
    server: &str,
    name: &str,
) -> Result<Vec<(u64, String)>, Box<dyn Error>> {
    common::send(&mut end.sink, support::sign_in(server, name)).await?;
    asked_by(end).await
}

/// `end` is answered that `peer` and they are connected now.
async fn accepted(end: &mut End, peer: u64) -> Result<(), Box<dyn Error>> {
    support::expect(&mut end.stream, |r| match r {
        InternalServiceResponse::PeerRegisterSuccess(s) if s.peer_cid == peer => Some(Ok(())),
        InternalServiceResponse::PeerRegisterFailure(no) => Some(Err(no.message.into())),
        _ => None,
    })
    .await?
}

async fn peers_of(end: &mut End) -> Result<Vec<u64>, Box<dyn Error>> {
    let list = InternalServiceRequest::ListRegisteredPeers {
        request_id: Uuid::new_v4(),
        cid: end.cid,
    };
    common::send(&mut end.sink, list).await?;
    support::expect(&mut end.stream, |r| match r {
        InternalServiceResponse::ListRegisteredPeersResponse(l) => {
            Some(l.peers.into_keys().collect())
        }
        _ => None,
    })
    .await
}

/// Closes `end`'s window and opens another on the session it leaves.
async fn another_window(
    agent: std::net::SocketAddr,
    end: End,
) -> Result<(End, Vec<(u64, String)>), Box<dyn Error>> {
    let cid = end.cid;
    drop(end);
    tokio::time::sleep(Duration::from_secs(1)).await;
    let (sink, stream) = open(agent).await?;
    let mut next = End { sink, stream, cid };
    let claim = InternalServiceRequest::ConnectionManagement {
        request_id: Uuid::new_v4(),
        management_command: ConfigCommand::ClaimSession {
            session_cid: cid,
            only_if_orphaned: true,
        },
    };
    common::send(&mut next.sink, claim).await?;
    let asked = asked_by(&mut next).await?;
    Ok((next, asked))
}

struct Pair {
    server: String,
    alice: End,
    bob: End,
    bobs_agent: std::net::SocketAddr,
}

/// Alice asks Bob, who is signed out, twice; then he signs in and is asked once.
async fn asked_while_away() -> Result<Pair, Box<dyn Error>> {
    common::setup_log();
    let server = format!("localhost:{}", support::spawn_server().await?);
    let (alices_agent, _a) = support::spawn_agent(&support::temp_store()).await?;
    let (bobs_agent, _b) = support::spawn_agent(&support::temp_store()).await?;
    let mut alice = end_at(alices_agent).await?;
    let mut bob = end_at(bobs_agent).await?;
    alice.cid = support::register(&mut alice.sink, &mut alice.stream, &server, "alice").await??;
    bob.cid = support::register(&mut bob.sink, &mut bob.stream, &server, "bob").await??;
    // Bob's window is told he signed out once the server's FINAL arrives, while the server's
    // session has yet to end: Alice asks in between, every time.
    let ending = citadel_proto::test_hooks::hold_signed_out_session(bob.cid);
    disconnect(&mut bob.sink, &mut bob.stream, bob.cid).await?;
    ask(&mut alice, bob.cid).await?;
    ask(&mut alice, bob.cid).await?;
    tokio::time::sleep(SETTLE).await;
    drop(ending);
    Ok(Pair {
        server,
        alice,
        bob,
        bobs_agent,
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn a_request_to_someone_offline_is_there_once_and_can_be_accepted(
) -> Result<(), Box<dyn Error>> {
    let Pair {
        server,
        mut alice,
        mut bob,
        bobs_agent,
    } = asked_while_away().await?;
    let from_alice = [(alice.cid, "alice".to_string())];
    assert_eq!(back(&mut bob, &server, "bob").await?, from_alice);

    let (mut bob, told) = another_window(bobs_agent, bob).await?;
    assert_eq!(told, from_alice, "a window opened later");

    ask(&mut bob, alice.cid).await?;
    accepted(&mut bob, alice.cid).await?;
    accepted(&mut alice, bob.cid).await?;
    assert_eq!(peers_of(&mut bob).await?, [alice.cid]);
    assert_eq!(peers_of(&mut alice).await?, [bob.cid]);

    let (mut bob, told) = another_window(bobs_agent, bob).await?;
    assert_eq!(told, [], "already answered");
    disconnect(&mut bob.sink, &mut bob.stream, bob.cid).await?;
    assert_eq!(
        back(&mut bob, &server, "bob").await?,
        [],
        "already connected"
    );
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn a_request_can_be_accepted_after_the_asker_signed_out() -> Result<(), Box<dyn Error>> {
    let Pair {
        server,
        mut alice,
        mut bob,
        ..
    } = asked_while_away().await?;
    disconnect(&mut alice.sink, &mut alice.stream, alice.cid).await?;
    assert_eq!(
        back(&mut bob, &server, "bob").await?,
        [(alice.cid, "alice".to_string())]
    );
    ask(&mut bob, alice.cid).await?;
    accepted(&mut bob, alice.cid).await?;

    assert_eq!(
        back(&mut alice, &server, "alice").await?,
        [],
        "she asked him; he has nothing to ask her"
    );
    assert_eq!(peers_of(&mut alice).await?, [bob.cid]);
    assert_eq!(peers_of(&mut bob).await?, [alice.cid]);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn an_asker_who_signed_in_again_is_told_of_the_acceptance() -> Result<(), Box<dyn Error>> {
    let Pair {
        server,
        mut alice,
        mut bob,
        ..
    } = asked_while_away().await?;
    disconnect(&mut alice.sink, &mut alice.stream, alice.cid).await?;
    assert_eq!(back(&mut alice, &server, "alice").await?, []);
    back(&mut bob, &server, "bob").await?;
    ask(&mut bob, alice.cid).await?;
    accepted(&mut bob, alice.cid).await?;
    accepted(&mut alice, bob.cid).await?;
    assert_eq!(peers_of(&mut alice).await?, [bob.cid]);
    Ok(())
}
