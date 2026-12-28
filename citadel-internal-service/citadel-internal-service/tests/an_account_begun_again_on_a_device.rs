//! An account that starts again on a device that has had it: registered again under its username
//! after a removal, and its phrase typed on a paired device that still holds it.

use crate::a_recovered_account_is_the_account::{all_taken, remove, what_is_taken};
use crate::agent_mailbox::{spawn_mailbox_server, spawn_messenger_agent, Kept};
use crate::identity::p2p::End;
use crate::pairing::certificates::{certify_wake, PRIMARY_WAKE};
use crate::pairing::paired;
use crate::support::temp_store;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use common::pq::PASSWORD;
use common::pq_accounts::password_offer;
use common::pq_window::{Offer, Window};
use std::error::Error;
use uuid::Uuid;

/// An account of a username that was deleted at the server and registered again. The same username
/// is the same account number, so what the device kept for the earlier account is what the new one
/// would find. `removed`: the page also had the agent remove the earlier account.
async fn registered_again(removed: bool) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, svc) = spawn_mailbox_server().await?;
    let server = tokio::net::lookup_host(&server)
        .await?
        .next()
        .ok_or("no address")?;
    let kept = Kept::fresh();
    let (agent, _agent) = spawn_messenger_agent(&temp_store(), &kept).await?;
    let mut window = Window::open(agent).await?;
    let user = common::pq::username("again");
    let earlier = window.register(server, &user, PASSWORD).await??.cid;
    let cid = window.sign_in(server, &user, &password_offer()).await??;
    let mut holder = End {
        sink: window.sink,
        stream: window.stream,
        cid,
    };
    certify_wake(&mut holder, PRIMARY_WAKE).await??;
    let mut window = Window::over(holder.sink, holder.stream);
    let request_id = Uuid::new_v4();
    let request = InternalServiceRequest::Deregister { request_id, cid };
    window.send(request).await?;
    let answer = window.next_of(request_id).await?;
    let gone = matches!(answer, InternalServiceResponse::DeregisterSuccess(_));
    assert!(gone, "{answer:?}");
    if removed {
        remove(&mut window, cid).await?;
    }
    assert_eq!(kept.standing_of(cid).await?, !removed);

    let again = window.register(server, &user, PASSWORD).await??.cid;
    assert_eq!(again, earlier);
    let offer = password_offer();
    all_taken(what_is_taken(window, server, &svc, &user, cid, &offer).await?);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_username_registered_again_is_a_whole_account() -> Result<(), Box<dyn Error>> {
    registered_again(true).await
}

/// The device still keeps the earlier account's standing, as an agent that left it there would.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn and_with_the_earlier_accounts_standing_left_behind() -> Result<(), Box<dyn Error>> {
    registered_again(false).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_phrase_on_a_paired_device_signs_no_device_out() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, _svc) = spawn_mailbox_server().await?;
    let server = tokio::net::lookup_host(&server)
        .await?
        .next()
        .ok_or("no address")?;
    let (agent_a, _a) = spawn_messenger_agent(&temp_store(), &Kept::fresh()).await?;
    let (agent_b, _b) = spawn_messenger_agent(&temp_store(), &Kept::fresh()).await?;
    let mut first = Window::open(agent_a).await?;
    let user = common::pq::username("held");
    let registered = first.register(server, &user, PASSWORD).await??;
    let cid = first.sign_in(server, &user, &password_offer()).await??;
    let (mut first, mut second, _) = paired(first, cid, agent_b).await?;
    second.disconnect(cid).await?;

    let answer = second
        .recover(server, &user, &registered.typed_phrase(), "Tablet")
        .await?;
    println!("ANSWER the phrase on the paired device: {answer:?}");
    assert_eq!(answer.recovered_cid, None);
    if let Ok(console) = answer.sign_in {
        second.disconnect(console).await?;
    }
    let by_itself = second.sign_in(server, &user, &Offer::default()).await?;
    println!("ANSWER the paired device signs in by itself: {by_itself:?}");
    assert_eq!(by_itself, Ok(cid));
    first.disconnect(cid).await?;
    let first_again = first.sign_in(server, &user, &password_offer()).await?;
    println!("ANSWER the first device signs in: {first_again:?}");
    assert_eq!(first_again, Ok(cid));
    let mut holder = End {
        sink: first.sink,
        stream: first.stream,
        cid,
    };
    certify_wake(&mut holder, PRIMARY_WAKE).await??;
    Ok(())
}
