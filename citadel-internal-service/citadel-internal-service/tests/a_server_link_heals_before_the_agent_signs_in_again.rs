//! The protocol heals a cut server link first; the agent signs the session in again only when the
//! heal ends without one, and only then do its windows see the outage (`ServerConnectionLost`).
//!
//! Over the real SDK, with a managed server that holds a session whose link dropped. The agent
//! reaches it through a `Proxy` that cuts the live link and, when told to, refuses new ones.

use crate::reconnect;
use crate::support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceResponse, RetryTarget, SupervisorState};
use citadel_sdk::prelude::*;
use reconnect::{list_peers, Proxy};
use std::error::Error;
use support::{
    expect, open, register, spawn_agent, spawn_agent_healing_once, temp_store, username,
};

/// What a window heard of the server link, in order.
#[derive(Debug, PartialEq)]
enum Heard {
    Heal(SupervisorState),
    Outage,
    Back,
}

fn heard_of(response: &InternalServiceResponse, cid: u64) -> Option<Heard> {
    match response {
        InternalServiceResponse::SupervisorNotification(n)
            if n.cid == cid && n.retrying == Some(RetryTarget::ServerLink) =>
        {
            Some(Heard::Heal(n.state))
        }
        InternalServiceResponse::ServerConnectionLost(lost) if lost.cid == cid => {
            Some(Heard::Outage)
        }
        InternalServiceResponse::ServerReconnected(back) if back.cid == cid => Some(Heard::Back),
        _ => None,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_cut_link_heals_under_the_same_session_with_no_outage_shown() -> Result<(), Box<dyn Error>>
{
    common::setup_log();
    let (server, server_addr) = common::server_info_skip_cert_verification::<StackedRatchet>();
    tokio::spawn(server);
    let proxy = Proxy::start(server_addr).await?;
    let store = temp_store();
    let (agent, _node) = spawn_agent(&store).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &proxy.addr.to_string(), &username()).await??;

    proxy.sever();
    let mut heard = Vec::new();
    expect(&mut stream, |response| {
        let event = heard_of(&response, cid)?;
        let healed = event == Heard::Heal(SupervisorState::Healed);
        heard.push(event);
        healed.then_some(())
    })
    .await
    .map_err(|e| format!("heard {heard:?}: {e}"))?;
    assert!(
        !heard.contains(&Heard::Outage) && !heard.contains(&Heard::Back),
        "a healed link was shown as an outage, or signed in again: {heard:?}"
    );
    let peers = list_peers(&mut sink, &mut stream, cid).await?;
    assert!(
        matches!(peers, InternalServiceResponse::ListAllPeersResponse(_)),
        "the same session carries requests again: {peers:?}"
    );
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}

#[tokio::test(flavor = "multi_thread")]
async fn a_heal_that_gives_up_hands_over_to_the_agents_sign_in_and_only_then_shows_the_outage(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) = common::server_info_skip_cert_verification::<StackedRatchet>();
    tokio::spawn(server);
    let proxy = Proxy::start(server_addr).await?;
    let store = temp_store();
    let (agent, _node) = spawn_agent_healing_once(&store, SERVER_RECONNECT).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &proxy.addr.to_string(), &username()).await??;

    proxy.refuse(true);
    proxy.sever();
    let mut heard = Vec::new();
    expect(&mut stream, |response| {
        let event = heard_of(&response, cid)?;
        if event == Heard::Outage {
            // The heal is over: the agent's own sign-in may now reach the server.
            proxy.refuse(false);
        }
        let back = event == Heard::Back;
        heard.push(event);
        back.then_some(())
    })
    .await
    .map_err(|e| format!("heard {heard:?}: {e}"))?;

    let gave_up = heard
        .iter()
        .position(|e| *e == Heard::Heal(SupervisorState::GaveUp))
        .unwrap_or_else(|| panic!("the heal never gave up: {heard:?}"));
    let outage = heard
        .iter()
        .position(|e| *e == Heard::Outage)
        .unwrap_or_else(|| panic!("the outage was never shown: {heard:?}"));
    assert_eq!(
        heard.first(),
        Some(&Heard::Heal(SupervisorState::Degraded)),
        "the heal's failed attempt is told first: {heard:?}"
    );
    assert!(
        gave_up < outage,
        "the outage was shown while the heal still ran: {heard:?}"
    );
    assert_eq!(
        heard.iter().filter(|e| **e == Heard::Outage).count(),
        1,
        "{heard:?}"
    );
    let peers = list_peers(&mut sink, &mut stream, cid).await?;
    assert!(
        matches!(peers, InternalServiceResponse::ListAllPeersResponse(_)),
        "the session signed in again carries requests: {peers:?}"
    );
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
