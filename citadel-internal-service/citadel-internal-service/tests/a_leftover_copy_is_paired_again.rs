//! A device that still holds a copy of an account it can no longer open takes the account again
//! by pairing, and keeps the messages it had and the ones it had not sent.
//!
//! The pairing answered "this device already holds an account" and left the person a removal to
//! do by hand, which takes those messages with it (docs/DEVICE-IDENTITY.md has the rule).
//!
//! Controls: skip `put_back` in device_pairing/enrol.rs, and the conversation is empty and the
//! unsent message never arrives; answer `Ok` from `may_replace`, and the other server's account
//! is overwritten and the open session's record is replaced under it.

use crate::identity::spawn_identity_agent;
use crate::pairing::{grant, join, paired, revoke};
use crate::support;
use citadel_internal_service_test_common::agent_ilm::conversation_send;
use citadel_internal_service_test_common::group::{peered, recv_until};
use citadel_internal_service_test_common::group_rejoin::sign_out;
use citadel_internal_service_test_common::pq::{spawn_server, username, Server, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::{Offer, Window};
use citadel_internal_service_test_common::{connect_p2p, setup_log, PeerHandle};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MessageStatus,
};
use citadel_sdk::prelude::default_session_security_settings;
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;
use uuid::Uuid;

const HOLDS: &str = "this device already holds an account";

async fn agent() -> Result<SocketAddr, Box<dyn Error>> {
    Ok(spawn_identity_agent(&support::temp_store()).await?.0)
}

async fn registered(
    at: SocketAddr,
    server: SocketAddr,
    name: &str,
) -> Result<(Window, u64), Box<dyn Error>> {
    let mut window = Window::open(at).await?;
    window.register(server, name, PASSWORD).await??;
    let cid = window.sign_in(server, name, &password_offer()).await??;
    Ok((window, cid))
}

pub fn handle(window: Window, cid: u64) -> PeerHandle {
    let (tx, rx) = window.bridge();
    (tx, rx, cid)
}

/// Writes `text` in the chat with `peer`; the agent keeps it, and sends it when it can.
pub async fn writes(from: &mut PeerHandle, peer: u64, text: &str) -> Result<(), Box<dyn Error>> {
    let (request_id, request) = conversation_send(from.2, peer, text);
    from.0.send(request)?;
    let answer = recv_until(&mut from.1, "the send's answer", |r| {
        r.request_id() == Some(&request_id)
            && !matches!(r, InternalServiceResponse::ConversationEvent(_))
    })
    .await;
    match answer {
        InternalServiceResponse::ConversationUpdated(_) => Ok(()),
        other => Err(format!("not kept: {other:?}").into()),
    }
}

/// The peer's device said it has the message: nothing of it is under way any more.
pub async fn acknowledged(by: &mut PeerHandle) {
    recv_until(&mut by.1, "the delivery receipt", |r| {
        matches!(r, InternalServiceResponse::ConversationEvent(e)
            if e.message.as_ref().is_some_and(|m| m.status == MessageStatus::Delivered))
    })
    .await;
}

pub async fn chat(of: &mut PeerHandle, peer_cid: u64) -> Result<Vec<String>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    of.0.send(InternalServiceRequest::ConversationPage {
        request_id,
        cid: of.2,
        peer_cid,
        page: None,
    })?;
    let answer = recv_until(&mut of.1, "the chat", |r| {
        r.request_id() == Some(&request_id)
    })
    .await;
    let InternalServiceResponse::ConversationPageResponse(page) = answer else {
        return Err(format!("no chat: {answer:?}").into());
    };
    let messages = page.page.map(|page| page.messages).unwrap_or_default();
    Ok(messages.into_iter().map(|m| m.content).collect())
}

#[tokio::test(flavor = "multi_thread")]
async fn it_keeps_its_messages_and_sends_what_it_had_not_sent() -> Result<(), Box<dyn Error>> {
    setup_log();
    let server = spawn_server(Server::PostQuantum);
    let (agent_a, agent_b, agent_c) = (agent().await?, agent().await?, agent().await?);
    let (name, friend) = (username("again"), username("friend"));
    let (first, cid) = registered(agent_a, server, &name).await?;
    let (mut first, phone, old_id) = paired(first, cid, agent_b).await?;
    first.disconnect(cid).await?;
    let (peer, peer_cid) = registered(agent_c, server, &friend).await?;
    let (mut phone, mut peer) = (handle(phone, cid), handle(peer, peer_cid));
    peered(&mut phone, &mut peer).await?;

    writes(&mut phone, peer_cid, "delivered").await?;
    acknowledged(&mut phone).await;
    sign_out(&peer.0, &mut peer.1, peer_cid).await?;
    writes(&mut phone, peer_cid, "not sent yet").await?;
    sign_out(&phone.0, &mut phone.1, cid).await?;

    first.sign_in(server, &name, &password_offer()).await??;
    revoke(&mut first, cid, &old_id).await?;
    let (mut first, phone, new_id) = paired(first, cid, agent_b).await?;
    assert_ne!(old_id, new_id, "the old device stays removed");
    first.disconnect(cid).await?;

    let mut phone = handle(phone, cid);
    assert_eq!(
        chat(&mut phone, peer_cid).await?,
        ["delivered", "not sent yet"]
    );
    let mut window = Window::open(agent_c).await?;
    window.sign_in(server, &friend, &password_offer()).await??;
    let mut peer = handle(window, peer_cid);
    let settings = default_session_security_settings();
    connect_p2p(
        &mut phone.0,
        &mut phone.1,
        cid,
        &mut peer.0,
        &mut peer.1,
        peer_cid,
        settings,
        None,
    )
    .await?;
    for _ in 0..60 {
        if chat(&mut peer, cid).await? == ["delivered", "not sent yet"] {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    Err("the unsent message never arrived".into())
}

#[tokio::test]
async fn another_servers_account_is_left_as_it_is() -> Result<(), Box<dyn Error>> {
    setup_log();
    let here = spawn_server(Server::PostQuantum);
    let other = spawn_server(Server::PostQuantum);
    let (agent_a, agent_b) = (agent().await?, agent().await?);
    let name = username("two");
    let (mut held, held_cid) = registered(agent_b, other, &name).await?;
    held.disconnect(held_cid).await?;
    let (first, cid) = registered(agent_a, here, &name).await?;
    assert_eq!(cid, held_cid, "one name is one CID on every server");

    let (_first, granted) = grant(first, cid, agent_b).await?;
    let refused = join(granted)
        .await?
        .err()
        .ok_or("another server's account was replaced")?;
    assert!(refused.contains(HOLDS), "{refused}");
    assert!(refused.contains(&other.port().to_string()), "{refused}");
    held.sign_in(other, &name, &password_offer()).await??;
    Ok(())
}

#[tokio::test]
async fn an_account_open_here_is_left_as_it_is() -> Result<(), Box<dyn Error>> {
    setup_log();
    let server = spawn_server(Server::PostQuantum);
    let (agent_a, agent_b) = (agent().await?, agent().await?);
    let name = username("open");
    let (first, cid) = registered(agent_a, server, &name).await?;
    let (mut first, mut phone, _) = paired(first, cid, agent_b).await?;
    phone.disconnect(cid).await?;
    first.disconnect(cid).await?;
    first.sign_in(server, &name, &password_offer()).await??;
    let (_first, granted) = grant(first, cid, agent_b).await?;
    phone.sign_in(server, &name, &Offer::default()).await??;

    let refused = join(granted)
        .await?
        .err()
        .ok_or("an open account was replaced")?;
    assert!(refused.contains(HOLDS), "{refused}");
    assert!(refused.contains("sign out here first"), "{refused}");
    writes(&mut handle(phone, cid), 4242, "still open").await
}
