//! The device mailbox through the agent, end to end: three agents (Alice's laptop, Alice's phone
//! joined by pairing, Bob) on a server hosting the mailbox, driven only by the UI's requests
//! (`MailboxSend`, `MailboxTake`, `MailboxCommit`, `GetMailboxState`).
//!
//! - Bob's one send is deposited for each of Alice's devices, and each takes it once.
//!   Control: make `MailboxKernel` build every session's device from `[0; 16]` → both devices
//!   publish into one box, the phone's key replaces the laptop's, and Bob's send is refused: no
//!   listed device verifies (`NoVerifiedDevices`, `Certificate`).
//! - Bob's agent dies after the send. Restarted on the same store, it still holds both copies and
//!   retries them, and once both are kept and acknowledged, nothing arrives a second time.
//!   Control: open the session's outbox on an in-process `MemoryKv` (live/session.rs) → nothing
//!   is pending after the restart.
//! - Once the laptop revokes the phone, the phone's box is gone. A server that lists the phone
//!   anyway gets no copy sealed to it: Bob checks the revocation list the server serves with the
//!   listing, and the send names the phone as skipped, revoked.
//!   Control: have `PublishedLists` serve no list → the phone is sent a copy.

use crate::agent_mailbox;
use crate::identity;
use crate::pairing;
use crate::support;

use agent_mailbox::*;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MailboxSkipped, MailboxUnverified,
};
use citadel_multipath::server::MailboxStore;
use citadel_multipath::Cid;
use identity::p2p::*;
use identity::*;
use pairing::*;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// `end` takes Bob's one message, once, and keeps it.
async fn takes_once(end: &mut End, id_hex: &str) -> Result<(), Box<dyn Error>> {
    let taken = take_until(end, |t| !t.items.is_empty()).await?;
    assert_eq!(taken.items.len(), 1, "{taken:?}");
    assert_eq!(
        (
            taken.items[0].body.as_slice(),
            taken.items[0].id_hex.as_str()
        ),
        (b"one".as_slice(), id_hex)
    );
    commit(end, &taken.items).await
}

#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn every_device_takes_bobs_deposit_once_across_a_crash_and_a_revoked_one_gets_none(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, svc) = spawn_mailbox_server().await?;
    let (bob_store, bob_kept) = (support::temp_store(), Kept::fresh());
    let (agent_l, _l) = spawn_messenger_agent(&support::temp_store(), &Kept::fresh()).await?;
    let (agent_p, _p) = spawn_messenger_agent(&support::temp_store(), &Kept::fresh()).await?;
    let (agent_b, bob_task) = spawn_messenger_agent(&bob_store, &bob_kept).await?;

    // Alice and Bob pin each other's identities over P2P: every key is checked under a pin.
    let mut laptop = end_at(agent_l).await?;
    laptop.cid =
        support::register(&mut laptop.sink, &mut laptop.stream, &server, "alice").await??;
    let mut bob = end_at(agent_b).await?;
    bob.cid = support::register(&mut bob.sink, &mut bob.stream, &server, "bob").await??;
    peer_register(&mut laptop, &mut bob).await?;
    let [at_laptop, at_bob] = connect(&mut laptop, &mut bob).await?;
    assert!(
        at_laptop.is_ok() && at_bob.is_ok(),
        "{at_laptop:?} {at_bob:?}"
    );
    let laptop_device = state(&mut laptop)
        .await?
        .map_err(|f| format!("{f:?}"))?
        .device;

    // The phone joins by pairing, then pins Bob too.
    let mut phone = end_at(agent_p).await?;
    let drop_box = DropBox::default();
    let (join_id, approve_id, _, _) = answered(&mut laptop, &mut phone, &drop_box, false).await?;
    ask(
        &mut phone.sink,
        &mut phone.stream,
        join_confirm(join_id, true),
        confirmed,
    )
    .await??;
    let confirm = approve_confirm(laptop.cid, approve_id, true);
    let grant = ask(&mut laptop.sink, &mut laptop.stream, confirm, granted).await??;
    disconnect(&mut laptop.sink, &mut laptop.stream, laptop.cid).await?;
    let request = join_grant(join_id, grant.grant_b64.clone());
    let InternalServiceRequest::DeviceJoinGrant { request_id, .. } = &request else {
        unreachable!()
    };
    let request_id = *request_id;
    let joined = ask(&mut phone.sink, &mut phone.stream, request, |r| match r {
        InternalServiceResponse::DeviceJoined(j) => Some(j),
        _ => None,
    })
    .await??;
    phone.cid = signed_in(&mut phone.stream, request_id).await??.cid;
    assert_eq!(phone.cid, laptop.cid);
    let [at_phone, _] = connect(&mut phone, &mut bob).await?;
    assert!(at_phone.is_ok(), "{at_phone:?}");
    let phone_device = state(&mut phone)
        .await?
        .map_err(|f| format!("{f:?}"))?
        .device;
    assert_eq!(phone_device.device_hex, grant.device_id_hex);
    assert_ne!(phone_device, laptop_device);
    disconnect(&mut phone.sink, &mut phone.stream, phone.cid).await?;

    // Both of Alice's devices are offline: Bob's one send is a deposit in each one's box.
    let sent = send(&mut bob, vec![laptop.cid], b"one")
        .await?
        .map_err(|f| format!("{f:?}"))?;
    let mut both = vec![laptop_device.clone(), phone_device.clone()];
    both.sort();
    assert_eq!(devices_of(&sent), both);
    assert_eq!(
        state(&mut bob)
            .await?
            .map_err(|f| format!("{f:?}"))?
            .pending,
        2
    );

    // Bob's agent dies. Restarted on the same store, it still holds both copies.
    bob_task.abort();
    tokio::time::sleep(Duration::from_millis(500)).await;
    let (agent_b, _b) = spawn_messenger_agent(&bob_store, &bob_kept).await?;
    let mut bob = end_at(agent_b).await?;
    bob.cid =
        support::sign_in_after_restart(&mut bob.sink, &mut bob.stream, &server, "bob").await?;
    assert_eq!(
        state(&mut bob)
            .await?
            .map_err(|f| format!("{f:?}"))?
            .pending,
        2,
        "the outbox did not survive the crash"
    );

    // Each device takes the message once and keeps it.
    sign_in_as(&mut phone, &joined.server_addr, None).await?;
    takes_once(&mut phone, &sent.id_hex).await?;
    disconnect(&mut phone.sink, &mut phone.stream, phone.cid).await?;
    sign_in_as(&mut laptop, &joined.server_addr, Some(support::PASSWORD)).await?;
    takes_once(&mut laptop, &sent.id_hex).await?;

    // Both copies are acknowledged to Bob, and past a retry nothing arrives again.
    let receipts = take_until(&mut bob, |t| t.delivered.len() >= 2).await?;
    assert!(receipts.delivered.iter().all(|r| r.id_hex == sent.id_hex));
    assert_eq!(
        state(&mut bob)
            .await?
            .map_err(|f| format!("{f:?}"))?
            .pending,
        0
    );
    tokio::time::sleep(Duration::from_secs(3)).await;
    let again = take(&mut laptop).await?.map_err(|f| format!("{f:?}"))?;
    assert!(again.items.is_empty(), "delivered twice: {again:?}");

    // What the server lists for the phone, for a server that keeps listing it after the revocation.
    let listed = svc
        .store
        .devices(Cid(laptop.cid))
        .await
        .map_err(|e| format!("{e:?}"))?;
    let phone_listing = listed
        .into_iter()
        .find(|(d, _)| hex(&d.device) == phone_device.device_hex)
        .ok_or("the phone is not listed")?;

    // The laptop revokes the phone, and the server drops its box.
    let revoke = InternalServiceRequest::RevokeAccountDevice {
        request_id: Uuid::new_v4(),
        cid: laptop.cid,
        device_id_hex: grant.device_id_hex.clone(),
    };
    let revoked = ask(&mut laptop.sink, &mut laptop.stream, revoke, |r| match r {
        InternalServiceResponse::AccountDeviceRevoked(r) => Some(r),
        _ => None,
    })
    .await??;
    assert!(revoked.published, "{:?}", revoked.not_published);
    let mut dropped = false;
    for _ in 0..40 {
        let left = svc.store.devices(Cid(laptop.cid)).await;
        if left.map_err(|e| format!("{e:?}"))?.len() == 1 {
            dropped = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    assert!(dropped, "the server kept the revoked phone's box");

    // A server that lists the revoked phone anyway: Bob checks the list it serves, seals no copy
    // to the phone, and says why.
    let (phone_id, phone_key) = phone_listing;
    svc.store
        .publish(phone_id, phone_key)
        .await
        .map_err(|e| format!("{e:?}"))?;
    let sent = send(&mut bob, vec![laptop.cid], b"two")
        .await?
        .map_err(|f| format!("{f:?}"))?;
    assert_eq!(devices_of(&sent), vec![laptop_device]);
    let revoked_phone = MailboxSkipped {
        device: phone_device,
        reason: MailboxUnverified::Revoked,
    };
    assert_eq!(sent.skipped, vec![revoked_phone]);
    let taken = take_until(&mut laptop, |t| !t.items.is_empty()).await?;
    assert_eq!(taken.items[0].body, b"two".to_vec());
    Ok(())
}
