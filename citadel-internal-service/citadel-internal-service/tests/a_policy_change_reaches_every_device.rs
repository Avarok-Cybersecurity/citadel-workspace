//! An account set back from password and key to the password alone asks no device for a key.
//!
//! Two devices of one account (the second joined by pairing) both sign in with the password and
//! the key. The first then sets the policy back to the password. From there the second signs in
//! with the password alone, whether or not it was signed in during the change, however the
//! changing session was opened, and after its server restarts. Each sign-in still offers the key
//! channel, as the page always does: what is asserted is that nobody is asked to touch it.

use crate::identity;
use crate::pairing;
use crate::restart;
use crate::support;

use citadel_internal_service_test_common::pq::{spawn_server, username, Server, PASSWORD};
use citadel_internal_service_test_common::pq_accounts::{add_key, password_offer};
use citadel_internal_service_test_common::pq_window::{FakeKey, Offer, Window};
use citadel_internal_service_test_common::setup_log;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, SignInManagementOp, SignInManagementOutcome,
    SignInPolicy,
};
use citadel_sdk::prelude::SecBuffer;
use identity::p2p::End;
use identity::{open, signed_in, spawn_identity_agent};
use pairing::*;
use restart::{listener, stop, Door, Host};
use std::error::Error;
use std::net::SocketAddr;
use std::time::Duration;

const DAY: Duration = Duration::from_secs(86_400);

fn policy(policy: SignInPolicy) -> SignInManagementOp {
    SignInManagementOp::SetSignInPolicy { policy }
}

fn password_and_key(key: &FakeKey) -> Offer {
    Offer {
        key: Some(key.clone()),
        resume_lifetime_s: Some(3_600),
        ..password_offer()
    }
}

/// Signs in with the password, able to answer a key: the CID and how often a key was asked.
async fn sign_in_asked(
    window: &mut Window,
    server: SocketAddr,
    name: &str,
    key: &FakeKey,
) -> Result<(u64, usize), Box<dyn Error>> {
    let outcome = window.connect(server, name, &password_and_key(key)).await?;
    match outcome.response {
        InternalServiceResponse::ConnectSuccess(success) => {
            Ok((success.cid, outcome.challenges.len()))
        }
        other => Err(format!(
            "refused after {} challenge(s): {other:?}",
            outcome.challenges.len()
        )
        .into()),
    }
}

/// Pairs the device at `agent` with the account signed in at `first`; its window, signed out.
async fn paired(
    first: Window,
    cid: u64,
    agent: SocketAddr,
) -> Result<(Window, Window), Box<dyn Error>> {
    let mut first = End {
        sink: first.sink,
        stream: first.stream,
        cid,
    };
    let (sink, stream) = open(agent).await?;
    let mut phone = End {
        sink,
        stream,
        cid: 0,
    };
    let drop_box = DropBox::default();
    let (join_id, approve_id, _, _) = answered(&mut first, &mut phone, &drop_box, false).await?;
    let confirm = join_confirm(join_id, true);
    ask(&mut phone.sink, &mut phone.stream, confirm, confirmed).await??;
    let confirm = approve_confirm(cid, approve_id, true);
    let grant = ask(&mut first.sink, &mut first.stream, confirm, granted).await??;
    let request = join_grant(join_id, grant.grant_b64);
    let InternalServiceRequest::DeviceJoinGrant { request_id, .. } = &request else {
        unreachable!()
    };
    let request_id = *request_id;
    ask(&mut phone.sink, &mut phone.stream, request, |r| {
        matches!(r, InternalServiceResponse::DeviceJoined(_)).then_some(())
    })
    .await??;
    signed_in(&mut phone.stream, request_id).await??;
    let mut phone = Window::over(phone.sink, phone.stream);
    phone.disconnect(cid).await?;
    Ok((Window::over(first.sink, first.stream), phone))
}

/// How the session that changes the policy was opened.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Changing {
    /// With the password and the key.
    WithTheKey,
    /// So, and brought back by its resume credential after its server restarted.
    Resumed,
}

async fn the_second_device_is_not_asked(
    changing: Changing,
    second_is_signed_in: bool,
) -> Result<(), Box<dyn Error>> {
    setup_log();
    let mut host = Host::new();
    host.resume = Some(DAY);
    let (mut running, upstream) = host.start(listener()?);
    let door = Door::open(upstream).await?;
    let server = door.addr;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let key = FakeKey::new(7);
    let name = username("twodev");

    let mut first = Window::open(agent_a).await?;
    first.register(server, &name, PASSWORD).await??;
    let cid = first.sign_in(server, &name, &password_offer()).await??;
    // Before the key: an account whose policy asks for one enrols no new device.
    let (mut first, mut phone) = paired(first, cid, agent_b).await?;
    first
        .manage(cid, add_key(), Some(PASSWORD), Some(&key))
        .await??;
    let both = policy(SignInPolicy::PasswordAndKey);
    first
        .manage(cid, both, Some(PASSWORD), Some(&key))
        .await??;
    first.disconnect(cid).await?;

    // Both devices sign in under the old policy, and both are asked for the key.
    let (_, asked) = sign_in_asked(&mut phone, server, &name, &key).await?;
    assert_eq!(asked, 1, "the second device under password and key");
    if !second_is_signed_in {
        phone.disconnect(cid).await?;
    }
    let (_, asked) = sign_in_asked(&mut first, server, &name, &key).await?;
    assert_eq!(asked, 1, "the first device under password and key");

    if changing == Changing::Resumed {
        stop(running).await;
        let (second, upstream) = host.start(listener()?);
        running = second;
        door.lead_to(upstream);
        let events = restart::link_events_to_the_end(&mut first, cid).await?;
        assert_eq!(events.last().map(String::as_str), Some("reconnected"));
    }

    let password_only = policy(SignInPolicy::Password);
    let set = first
        .manage(cid, password_only, Some(PASSWORD), Some(&key))
        .await??;
    assert_eq!(set, SignInManagementOutcome::PolicySet);

    if second_is_signed_in {
        phone.disconnect(cid).await?;
    }
    let (_, asked) = sign_in_asked(&mut phone, server, &name, &key).await?;
    assert_eq!(asked, 0, "the second device was asked for a key");
    phone.disconnect(cid).await?;
    first.disconnect(cid).await?;

    // What the server stored says the same to the process that reads it next.
    stop(running).await;
    let (_running, upstream) = host.start(listener()?);
    door.lead_to(upstream);
    for (device, window) in [("second", &mut phone), ("first", &mut first)] {
        let (_, asked) = sign_in_asked(window, server, &name, &key).await?;
        assert_eq!(asked, 0, "the {device} device, after a restart");
        window.disconnect(cid).await?;
    }
    Ok(())
}

#[tokio::test]
async fn set_by_a_session_the_key_opened() -> Result<(), Box<dyn Error>> {
    the_second_device_is_not_asked(Changing::WithTheKey, false).await
}

#[tokio::test]
async fn set_while_the_second_device_is_signed_in() -> Result<(), Box<dyn Error>> {
    the_second_device_is_not_asked(Changing::WithTheKey, true).await
}

#[tokio::test]
async fn set_by_a_session_its_credential_brought_back() -> Result<(), Box<dyn Error>> {
    the_second_device_is_not_asked(Changing::Resumed, false).await
}

/// Control: compare a window's password with the recorded one alone, and the new one is refused.
#[tokio::test]
async fn a_password_changed_on_another_device_opens_the_session_here() -> Result<(), Box<dyn Error>>
{
    setup_log();
    let server = spawn_server(Server::PostQuantum);
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let name = username("newpass");
    let mut first = Window::open(agent_a).await?;
    first.register(server, &name, PASSWORD).await??;
    let cid = first.sign_in(server, &name, &password_offer()).await??;
    let (mut first, mut phone) = paired(first, cid, agent_b).await?;
    phone.sign_in(server, &name, &password_offer()).await??;

    let new = "a different battery staple";
    let change = SignInManagementOp::SetPassword {
        new_password: SecBuffer::from(new),
    };
    first.manage(cid, change, Some(PASSWORD), None).await??;

    let mut second = Window::open(agent_b).await?;
    let (joined, _) = second.open_here_too(cid, Some("neither"), None).await?;
    assert!(joined.is_err(), "{joined:?}");
    let (joined, _) = second.open_here_too(cid, Some(new), None).await?;
    assert!(joined.is_ok(), "{joined:?}");
    Ok(())
}
