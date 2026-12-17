//! Someone invited to a group while signed out is pushed once and finds the invitation, end to end
//! over the real SDK: two agents running the shipped messenger and hosted ILM on a server hosting
//! the mailbox. Bob is signed out when Alice creates a group with him in it, and her app tells him
//! what it is (the UI's `GroupInviteDetails`). No live link reaches him, so since 0.15.24 that
//! message is itself held in his device mailbox, and its deposit is the push: no wake is added.
//! Bob signs back in and has the invitation to answer. Signed out again, he is invited twice more
//! and told of it by one more message, which is at most held in turn: still no wake. One of the two
//! groups ends before he is back, and he finds the invitation to the other alone.
//!
//! Controls: leave `GroupInviteDetails` out of `invited_to_group` (conversations/command.rs) → no
//! wake; mail nobody the invitation (group_invitees.rs `send_invitations`), or let go of the mail at
//! sign-in (responses/mailbox_delivery.rs) → Bob is woken and finds nothing; neither take back a group's unread
//! invitations when it ends nor mail that it did (group_invitees.rs) → he is offered the one that
//! ended; let an ack wake (citadel-multipath wire.rs `Kind::wakes_its_device`) → two pushes in the
//! second round whenever Bob signs out before Alice's messenger acks his last deposit (CI runs
//! 49470577571, 49704181162; about one run in four with sixteen in parallel).

use crate::a_member_who_stops_acknowledging_is_woken_once::*;
use crate::agent_mailbox::*;
use crate::identity::p2p::*;
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::{MessageGroupKey, UserIdentifier};
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

const DETAILS: &[u8] = include_bytes!("fixtures/p2p_commands/group-invite-details.cbor");

async fn create_group_with(
    owner: &mut End,
    member: u64,
) -> Result<MessageGroupKey, Box<dyn Error>> {
    let create = InternalServiceRequest::GroupCreate {
        cid: owner.cid,
        request_id: Uuid::new_v4(),
        initial_users_to_invite: Some(vec![UserIdentifier::from(member)]),
    };
    common::send(&mut owner.sink, create).await?;
    support::expect(&mut owner.stream, |r| match r {
        InternalServiceResponse::GroupCreateSuccess(made) => Some(Ok(made.group_key)),
        InternalServiceResponse::GroupCreateFailure(no) => Some(Err(no.message.into())),
        _ => None,
    })
    .await?
}

async fn end_group(owner: &mut End, group_key: MessageGroupKey) -> Result<(), Box<dyn Error>> {
    let end = InternalServiceRequest::GroupEnd {
        cid: owner.cid,
        group_key,
        request_id: Uuid::new_v4(),
    };
    common::send(&mut owner.sink, end).await?;
    support::expect(&mut owner.stream, |r| match r {
        InternalServiceResponse::GroupEndSuccess(_) => Some(Ok(())),
        InternalServiceResponse::GroupEndFailure(no) => Some(Err(no.message.into())),
        _ => None,
    })
    .await?
}

/// The groups `invitee` may still join, as the app asks for them when it opens: once there are
/// any, with a moment for the rest of the same mail.
async fn invited_to(invitee: &mut End) -> Result<Vec<MessageGroupKey>, Box<dyn Error>> {
    for _ in 0..10 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        if !pending_invites(invitee).await?.is_empty() {
            tokio::time::sleep(Duration::from_secs(1)).await;
            return pending_invites(invitee).await;
        }
    }
    Ok(Vec::new())
}

async fn pending_invites(invitee: &mut End) -> Result<Vec<MessageGroupKey>, Box<dyn Error>> {
    let list = InternalServiceRequest::GroupListJoined {
        cid: invitee.cid,
        request_id: Uuid::new_v4(),
    };
    common::send(&mut invitee.sink, list).await?;
    support::expect(&mut invitee.stream, |r| match r {
        InternalServiceResponse::GroupListJoinedSuccess(listed) => Some(Ok(listed
            .pending_invites
            .iter()
            .map(|invite| invite.group_key)
            .collect())),
        InternalServiceResponse::GroupListJoinedFailure(no) => Some(Err(no.message.into())),
        _ => None,
    })
    .await?
}

#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn an_invitation_wakes_a_sleeping_member_once_and_is_there_when_they_open_the_app(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, svc) = spawn_mailbox_server().await?;
    let (agent_a, _a) = spawn_messenger_agent(&support::temp_store(), &Kept::fresh()).await?;
    let (agent_b, _b) = spawn_messenger_agent(&support::temp_store(), &Kept::fresh()).await?;
    let mut alice = end_at(agent_a).await?;
    alice.cid = support::register(&mut alice.sink, &mut alice.stream, &server, "alice").await??;
    let mut bob = end_at(agent_b).await?;
    bob.cid = support::register(&mut bob.sink, &mut bob.stream, &server, "bob").await??;
    peer_register(&mut alice, &mut bob).await?;
    let [at_alice, at_bob] = connect(&mut alice, &mut bob).await?;
    assert!(
        at_alice.is_ok() && at_bob.is_ok(),
        "{at_alice:?} {at_bob:?}"
    );
    let phone = state(&mut bob).await?.map_err(|f| format!("{f:?}"))?.device;
    let phone = device(phone.cid, &phone.device_hex)?;
    send_reliable(&mut alice, bob.cid, HELLO).await?;
    tokio::time::sleep(Duration::from_secs(2)).await;

    crate::identity::disconnect(&mut bob.sink, &mut bob.stream, bob.cid).await?;
    let roadmap = create_group_with(&mut alice, bob.cid).await?;
    send_reliable(&mut alice, bob.cid, DETAILS).await?;
    until_held(&svc, phone, 1, SETTLE).await?;
    tokio::time::sleep(WAKE_DUE).await;
    assert_eq!(
        woken_by_box(&svc, phone).await?,
        1,
        "woken on top of the held message"
    );

    bob.cid =
        support::sign_in_after_restart(&mut bob.sink, &mut bob.stream, &server, "bob").await?;
    until_held(&svc, phone, 0, SETTLE).await?;
    assert_eq!(invited_to(&mut bob).await?, [roadmap], "woken for nothing");

    crate::identity::disconnect(&mut bob.sink, &mut bob.stream, bob.cid).await?;
    let gone = create_group_with(&mut alice, bob.cid).await?;
    send_reliable(&mut alice, bob.cid, DETAILS).await?;
    end_group(&mut alice, gone).await?;
    let still_there = create_group_with(&mut alice, bob.cid).await?;
    tokio::time::sleep(WAKE_DUE).await;
    // The message telling him is held once Alice's agent sees that no link reaches him; until then
    // it is retried over the link, and this group's invitation has had its wake. Never a wake
    // beside it: at most the one held message pushed him. Alice's messenger may also have left an
    // ack of his last deposit, if he signed out before it reached him: held, but it pushes nobody
    // (citadel-multipath server_an_ack_wakes_nobody.rs).
    let pushed = woken_by_box(&svc, phone).await?;
    assert!(
        pushed <= 1,
        "{pushed} pushes: a wake beside the held message"
    );

    bob.cid =
        support::sign_in_after_restart(&mut bob.sink, &mut bob.stream, &server, "bob").await?;
    let invited = invited_to(&mut bob).await?;
    assert_eq!(invited, [still_there], "and not {gone:?}");
    Ok(())
}
