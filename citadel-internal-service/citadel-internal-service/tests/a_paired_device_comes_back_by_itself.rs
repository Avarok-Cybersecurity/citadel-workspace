//! A device added by pairing signs in with a key of its own, so a dropped link brings it back
//! with nothing typed.
//!
//! The sign-in a pairing ends in holds no password and no resume credential (the SDK grants a
//! device's sign-in none), so the agent had nothing to reconnect with: the first deploy of the
//! server signed every paired device out.
//!
//! Controls: pass no device to `sign_in::kept` from `connect.rs`, and the first test ends
//! "disconnected"; drop the `attached` answer there, and the window that asks while its session
//! is on its way back is told its password is invalid.

use crate::identity::spawn_identity_agent;
use crate::pairing::{paired, revoke};
use crate::restart::{link_events_to_the_end, listener, stop, Door, Host, Running};
use crate::support;
use citadel_internal_service_test_common::pq::{username, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::password_offer;
use citadel_internal_service_test_common::pq_window::{Offer, Window};
use citadel_internal_service_test_common::setup_log;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, SignedOutSession,
};
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;
use uuid::Uuid;

const NOTHING: Offer = Offer {
    password: None,
    key: None,
    recovery_phrase: None,
    admission: None,
    resume_lifetime_s: None,
};

/// An account on its first device, signed out there, and a phone paired to it, signed in.
struct Paired {
    host: Host,
    running: Running,
    door: Door,
    name: String,
    cid: u64,
    first: Window,
    phone: Window,
    phone_id: String,
    phone_agent: SocketAddr,
}

async fn account() -> Result<Paired, Box<dyn Error>> {
    setup_log();
    let mut host = Host::new();
    host.resume = Some(Duration::from_secs(86_400));
    let (running, upstream) = host.start(listener()?);
    let door = Door::open(upstream).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let name = username("stays");
    let mut first = Window::open(agent_a).await?;
    first.register(door.addr, &name, PASSWORD).await??;
    let cid = first.sign_in(door.addr, &name, &password_offer()).await??;
    let (mut first, phone, phone_id) = paired(first, cid, agent_b).await?;
    // One session per account: the phone's took its place, and it must not come back for it.
    first.disconnect(cid).await?;
    Ok(Paired {
        host,
        running,
        door,
        name,
        cid,
        first,
        phone,
        phone_id,
        phone_agent: agent_b,
    })
}

async fn sessions(window: &mut Window) -> Result<(usize, Vec<SignedOutSession>), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    window
        .send(InternalServiceRequest::GetSessions { request_id })
        .await?;
    match window.next_of(request_id).await? {
        InternalServiceResponse::GetSessionsResponse(listed) => {
            Ok((listed.sessions.len(), listed.signed_out))
        }
        other => Err(format!("{other:?}").into()),
    }
}

#[tokio::test]
async fn its_server_restarts_and_it_is_back_once() -> Result<(), Box<dyn Error>> {
    let Paired {
        host,
        running,
        door,
        name,
        cid,
        mut phone,
        first: _first,
        ..
    } = account().await?;
    stop(running).await;
    // The page asks while the agent is bringing the session back: it is given that session,
    // and no sign-in of its own starts beside it.
    tokio::time::sleep(Duration::from_secs(1)).await;
    let asked = phone.connect(door.addr, &name, &NOTHING).await?;
    assert!(
        matches!(
            asked.response,
            InternalServiceResponse::SessionAlreadyActive(_)
        ),
        "{:?}",
        asked.response
    );
    let (_running, upstream) = host.start(listener()?);
    door.lead_to(upstream);
    let events = link_events_to_the_end(&mut phone, cid).await?;
    assert_eq!(events.last().map(String::as_str), Some("reconnected"));
    assert_eq!(sessions(&mut phone).await?.0, 1);
    Ok(())
}

/// Control: hand the session to any window (`attached` answering `true`).
#[tokio::test]
async fn a_window_that_is_not_attached_gets_nothing_for_nothing() -> Result<(), Box<dyn Error>> {
    let Paired {
        door,
        name,
        mut phone,
        phone_agent,
        running: _running,
        first: _first,
        ..
    } = account().await?;
    let mut stranger = Window::open(phone_agent).await?;
    let asked = stranger.connect(door.addr, &name, &NOTHING).await?;
    assert!(
        matches!(asked.response, InternalServiceResponse::ConnectFailure(_)),
        "{:?}",
        asked.response
    );
    assert_eq!(sessions(&mut phone).await?.0, 1, "and its session stays");
    Ok(())
}

/// Control: retry a refusal (`PreconnectRefused` out of `REFUSALS`), and it never ends.
#[tokio::test]
async fn removed_from_the_account_it_is_signed_out_and_told() -> Result<(), Box<dyn Error>> {
    let Paired {
        door,
        name,
        cid,
        mut first,
        mut phone,
        phone_id,
        running: _running,
        ..
    } = account().await?;
    // The first device signs in, which ends the phone's session, and removes the phone.
    first.sign_in(door.addr, &name, &password_offer()).await??;
    revoke(&mut first, cid, &phone_id).await?;
    let events = link_events_to_the_end(&mut phone, cid).await?;
    assert_eq!(events.last().map(String::as_str), Some("disconnected"));
    let (open, signed_out) = sessions(&mut phone).await?;
    assert_eq!((open, signed_out.len()), (0, 1));
    assert!(
        signed_out[0].reason.contains("may have been removed"),
        "{:?}",
        signed_out[0]
    );
    Ok(())
}

#[tokio::test]
async fn signed_out_on_purpose_it_stays_signed_out() -> Result<(), Box<dyn Error>> {
    let Paired {
        host,
        running,
        door,
        cid,
        mut phone,
        first: _first,
        ..
    } = account().await?;
    stop(running).await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    // While the agent is bringing it back.
    phone.disconnect(cid).await?;
    let (_running, upstream) = host.start(listener()?);
    door.lead_to(upstream);
    tokio::time::sleep(Duration::from_secs(8)).await;
    let (open, signed_out) = sessions(&mut phone).await?;
    assert_eq!((open, signed_out.len()), (0, 0));
    Ok(())
}
