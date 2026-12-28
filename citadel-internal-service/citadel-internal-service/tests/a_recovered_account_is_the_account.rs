//! An account that recovers with its phrase is the account from then on: what its device's
//! identity makes is taken by the server, on a new device and on the device it was removed from.
//! Two histories, the same steps:
//! - it had published no identity;
//! - it had published one, by certifying its first device's wake key.
//!
//! "The server takes it" is asked the way the server asks: the published mailbox key and the wake
//! certificate are checked under the identity the server holds (`PublishedMailboxKey::verify`,
//! `verify_wake_key`), as the workspace server's own checks do.

use crate::agent_mailbox::{spawn_mailbox_server, spawn_messenger_agent, Kept};
use crate::identity::p2p::End;
use crate::identity::spawn_identity_agent;
use crate::mailbox_support::Svc;
use crate::pairing::certificates::{certify_wake, wake_key, JOINER_WAKE, PRIMARY_WAKE};
use crate::pairing::{grant, join};
use crate::support::temp_store;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, SignInManagementOp,
};
use citadel_multipath::server::MailboxStore;
use citadel_multipath::Cid;
use citadel_sdk::prelude::SecBuffer;
use citadel_user::device_cert_mailbox::PublishedMailboxKey;
use citadel_user::device_cert_wake::verify_wake_key;
use common::pq::PASSWORD;
use common::pq_accounts::password_offer;
use common::pq_window::{Offer, Window};
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

const NEW_PASSWORD: &str = "a fresh start, remembered";

/// Where the account is recovered.
enum On {
    ANewDevice,
    TheDeviceItWasRemovedFrom,
}

pub async fn remove(window: &mut Window, cid: u64) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::RemoveLocalAccount { request_id, cid };
    window.send(request).await?;
    match window.next_of(request_id).await? {
        InternalServiceResponse::RemoveLocalAccountSuccess(_) => Ok(()),
        other => Err(format!("not removed: {other:?}").into()),
    }
}

fn end(window: Window, cid: u64) -> End {
    End {
        sink: window.sink,
        stream: window.stream,
        cid,
    }
}

/// Whether the mailbox key a device of `cid` published is one the server's check takes, given time
/// to be published.
async fn mailbox_key_taken(svc: &Arc<Svc>, cid: u64) -> Result<(), String> {
    let mut answer = listed_mailbox_key(svc, cid).await;
    for _ in 0..40 {
        if answer.is_ok() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
        answer = listed_mailbox_key(svc, cid).await;
    }
    answer
}

async fn listed_mailbox_key(svc: &Arc<Svc>, cid: u64) -> Result<(), String> {
    let accounts = svc.verifier.0.get().ok_or("the server has not started")?;
    let listed = svc
        .store
        .devices(Cid(cid))
        .await
        .map_err(|err| format!("{err:?}"))?;
    let (device, key) = listed.last().ok_or("no device published a mailbox key")?;
    let published = accounts
        .published_device_identity(cid)
        .await
        .map_err(|err| err.into_string())?
        .ok_or("the account has published no identity")?;
    PublishedMailboxKey::from_bytes(&key.0)
        .and_then(|key| {
            key.verify(
                &published.identity_key,
                Some(&published.list),
                &device.device,
            )
        })
        .map(|_| ())
        .map_err(|why| why.to_string())
}

type Answers = Vec<(String, Result<(), String>)>;

/// The account's wake key, mailbox key and pairing, each as the server answered it; asked twice,
/// signed out and in between.
pub async fn what_is_taken(
    mut window: Window,
    server: SocketAddr,
    svc: &Arc<Svc>,
    user: &str,
    cid: u64,
    offer: &Offer,
) -> Result<Answers, Box<dyn Error>> {
    let mut answers = Vec::new();
    for round in ["first", "second"] {
        let signed_in = window.sign_in(server, user, offer).await??;
        assert_eq!(signed_in, cid);
        let mut holder = end(window, cid);
        let certified = certify_wake(&mut holder, JOINER_WAKE).await?;
        let accounts = svc.verifier.0.get().ok_or("the server has not started")?;
        let taken = match (certified, accounts.published_device_identity(cid).await?) {
            (Ok(certificate), Some(held)) => verify_wake_key(
                &certificate,
                &held.identity_key,
                Some(&held.list),
                &certificate.device_id,
                &wake_key(JOINER_WAKE),
            )
            .map_err(|why| format!("{why:?}")),
            (Ok(_), None) => Err("the account has published no identity".to_string()),
            (Err(refused), _) => Err(refused),
        };
        answers.push((format!("wake key, {round} sign-in"), taken));
        let mailbox = mailbox_key_taken(svc, cid).await;
        answers.push((format!("mailbox key, {round} sign-in"), mailbox));
        window = Window::over(holder.sink, holder.stream);
        window.disconnect(cid).await?;
    }

    let _ = window.sign_in(server, user, offer).await??;
    let (phone_agent, _phone) = spawn_identity_agent(&temp_store()).await?;
    let paired = match grant(window, cid, phone_agent).await {
        Ok((mut window, granted)) => {
            window.disconnect(cid).await?;
            join(granted).await?.map(|_| ())
        }
        Err(refused) => Err(refused.to_string()),
    };
    answers.push(("pairing".to_string(), paired));
    Ok(answers)
}

async fn after_a_recovery(published_before: bool, on: On) -> Result<Answers, Box<dyn Error>> {
    common::setup_log();
    let (server, svc) = spawn_mailbox_server().await?;
    let server = tokio::net::lookup_host(&server)
        .await?
        .next()
        .ok_or("the server's name resolves to nothing")?;
    let (first_agent, _first) = spawn_messenger_agent(&temp_store(), &Kept::fresh()).await?;
    let mut first = Window::open(first_agent).await?;
    let user = common::pq::username("moved");
    let registered = first.register(server, &user, PASSWORD).await??;
    let cid = registered.cid;
    let signed_in = first.sign_in(server, &user, &password_offer()).await??;
    let mut primary = end(first, signed_in);
    if published_before {
        certify_wake(&mut primary, PRIMARY_WAKE).await??;
    }
    first = Window::over(primary.sink, primary.stream);
    first.disconnect(cid).await?;

    let (new_agent, _second) = spawn_messenger_agent(&temp_store(), &Kept::fresh()).await?;
    let mut window = match on {
        On::ANewDevice => Window::open(new_agent).await?,
        On::TheDeviceItWasRemovedFrom => {
            remove(&mut first, cid).await?;
            first
        }
    };
    let recovered = window
        .recover(server, &user, &registered.typed_phrase(), "New laptop")
        .await?;
    assert_eq!(recovered.recovered_cid, Some(cid), "{recovered:?}");
    let console = recovered.sign_in?;
    let set = SignInManagementOp::SetPassword {
        new_password: SecBuffer::from(NEW_PASSWORD),
    };
    let _password_set = window.manage(console, set, None, None).await??;
    window.disconnect(console).await?;

    let offer = Offer {
        password: Some(NEW_PASSWORD.to_string()),
        ..Default::default()
    };
    what_is_taken(window, server, &svc, &user, cid, &offer).await
}

pub fn all_taken(answers: Answers) {
    for (what, answer) in &answers {
        println!("ANSWER {what}: {answer:?}");
    }
    let refused: Vec<_> = answers.iter().filter(|(_, a)| a.is_err()).collect();
    assert!(refused.is_empty(), "{refused:#?}");
}

type Outcome = Result<(), Box<dyn Error>>;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_account_that_published_no_identity_recovers_whole() -> Outcome {
    all_taken(after_a_recovery(false, On::ANewDevice).await?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_account_that_published_its_identity_recovers_whole() -> Outcome {
    all_taken(after_a_recovery(true, On::ANewDevice).await?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn and_on_the_device_it_was_removed_from_having_published_none() -> Outcome {
    all_taken(after_a_recovery(false, On::TheDeviceItWasRemovedFrom).await?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn and_on_the_device_it_was_removed_from_having_published_one() -> Outcome {
    all_taken(after_a_recovery(true, On::TheDeviceItWasRemovedFrom).await?);
    Ok(())
}
