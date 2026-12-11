//! A new device joins an account by QR pairing, end to end: three agents (the primary, the new
//! device, a peer) and an in-process server, driven through the UI's requests, with an
//! in-memory drop box carrying the blobs as the page would.
//!
//! - The new device enrols and is signed in with no password; the peer that pinned the account's
//!   identity sees the new device as that identity, with no changed key.
//!   Control: sign `Certified` standings with `KexAuth::sign_with` (standing.rs) → the peer sees
//!   a changed key and the connection is refused.
//! - The grant names the server as the person typed it, not the address it resolved to.
//!   Control: carry the session's dialled address in `account_for` → `[::1]:port`.
//! - Signed out, it signs in again; the primary revokes it, the list is published, and the
//!   server refuses its next sign-in.
//!   Control: skip `publish_revocations` in requests/account_devices.rs → the device signs in.
//! - Nothing is sealed unless both people confirmed the codes; an offer is answered once; a
//!   confirmed pairing seals once; the new device opens no grant before it confirmed.
//!   Control: ignore `codes_match` in `DeviceApproveConfirm` → a grant is sealed on a mismatch.

use crate::identity;
use crate::pairing;
use crate::support;

use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{DeviceRole, InternalServiceRequest, InternalServiceResponse};
use identity::p2p::*;
use identity::*;
use pairing::*;
use parking_lot::Mutex;
use std::error::Error;
use std::sync::Arc;
use uuid::Uuid;

fn connect_id(request: &InternalServiceRequest) -> Uuid {
    match request {
        InternalServiceRequest::Connect { request_id, .. } => *request_id,
        _ => unreachable!(),
    }
}

/// The phone's password-less sign-in: its CID, or the refusal.
async fn phone_sign_in(
    phone: &mut End,
    server: &str,
) -> Result<Result<u64, String>, Box<dyn Error>> {
    let request = sign_in(server, "alice", None);
    let id = connect_id(&request);
    common::send(&mut phone.sink, request).await?;
    let outcome = signed_in(&mut phone.stream, id).await?;
    if let Ok(success) = &outcome {
        phone.cid = success.cid;
    }
    Ok(outcome.map(|success| success.cid))
}

#[tokio::test]
async fn a_device_joins_without_a_password_as_its_identity_and_is_revoked(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([41; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_c, _c) = spawn_identity_agent(&support::temp_store()).await?;
    let mut alice = password_end(agent_a, &server, "alice").await?;
    let mut bob = password_end(agent_c, &server, "bob").await?;
    peer_register(&mut alice, &mut bob).await?;
    let alice_fp = own_fingerprint(&mut alice, bob.cid).await?;
    let [_, at_bob] = connect(&mut alice, &mut bob).await?;
    assert_eq!(at_bob, verified(&alice_fp), "bob pinned alice's identity");

    let (sink, stream) = open(agent_b).await?;
    let mut phone = End {
        sink,
        stream,
        cid: 0,
    };
    let drop_box = DropBox::default();
    let (join_id, approve_id, joiner_saw, approver_saw) =
        answered(&mut alice, &mut phone, &drop_box, false).await?;
    assert_eq!(joiner_saw, approver_saw, "both screens show one code");
    ask(
        &mut phone.sink,
        &mut phone.stream,
        join_confirm(join_id, true),
        confirmed,
    )
    .await??;
    let confirm = approve_confirm(alice.cid, approve_id, true);
    let grant = ask(&mut alice.sink, &mut alice.stream, confirm, granted).await??;
    let digest = "grant-slot";
    drop_box.put(digest, "grant", grant.grant_b64.clone());

    // One live session per account: the primary signs out before the new device signs in.
    disconnect(&mut alice.sink, &mut alice.stream, alice.cid).await?;
    let request = join_grant(join_id, drop_box.get(digest, "grant"));
    let request_id = match &request {
        InternalServiceRequest::DeviceJoinGrant { request_id, .. } => *request_id,
        _ => unreachable!(),
    };
    let joined = ask(&mut phone.sink, &mut phone.stream, request, |r| match r {
        InternalServiceResponse::DeviceJoined(j) => Some(j),
        _ => None,
    })
    .await??;
    assert_eq!((joined.cid, joined.username.as_str()), (alice.cid, "alice"));
    assert!(!joined.primary);
    assert_eq!(
        joined.server_addr, server.addr,
        "the host the account was registered to"
    );
    phone.cid = signed_in(&mut phone.stream, request_id).await??.cid;
    assert_eq!(phone.cid, alice.cid, "signed in, with no password");
    assert_eq!(standing(&mut phone).await?, DeviceRole::Certified);

    let [at_phone, at_bob] = connect(&mut phone, &mut bob).await?;
    assert_eq!(
        at_bob,
        verified(&alice_fp),
        "the same identity, no changed key"
    );
    assert!(at_phone.is_ok());
    let at_bob = peer_identity(&mut bob, alice.cid).await?;
    assert_eq!(at_bob.pending_fingerprint, None);

    // Signed out, the phone signs in again with no password: the baseline the revocation is
    // judged against, under the same conditions.
    disconnect(&mut phone.sink, &mut phone.stream, phone.cid).await?;
    let baseline = phone_sign_in(&mut phone, &joined.server_addr).await?;
    assert_eq!(baseline.map_err(|err| err.to_string())?, alice.cid);
    disconnect(&mut phone.sink, &mut phone.stream, phone.cid).await?;

    // The primary revokes the phone; its next sign-in is refused.
    let back = sign_in(&server.addr, "alice", Some(support::PASSWORD));
    let back_id = connect_id(&back);
    common::send(&mut alice.sink, back).await?;
    signed_in(&mut alice.stream, back_id).await??;
    assert_eq!(standing(&mut alice).await?, DeviceRole::Primary);
    let revoke = InternalServiceRequest::RevokeAccountDevice {
        request_id: Uuid::new_v4(),
        cid: alice.cid,
        device_id_hex: grant.device_id_hex.clone(),
    };
    let revoked = ask(&mut alice.sink, &mut alice.stream, revoke, |r| match r {
        InternalServiceResponse::AccountDeviceRevoked(r) => Some(r),
        _ => None,
    })
    .await??;
    assert_eq!(revoked.revocation_epoch, 1);
    assert!(
        revoked.published,
        "not published: {:?}",
        revoked.not_published
    );
    disconnect(&mut alice.sink, &mut alice.stream, alice.cid).await?;
    let refused = phone_sign_in(&mut phone, &joined.server_addr).await?;
    assert!(refused.is_err(), "a revoked device signed in");
    Ok(())
}

#[tokio::test]
async fn nothing_is_sealed_without_both_confirmations_and_nothing_twice(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([42; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let mut alice = password_end(agent_a, &server, "alice").await?;
    let (sink, stream) = open(agent_b).await?;
    let mut phone = End {
        sink,
        stream,
        cid: 0,
    };
    let drop_box = DropBox::default();

    // A mismatch on the approver seals nothing and ends the pairing.
    let (join_id, approve_id, _, _) = answered(&mut alice, &mut phone, &drop_box, false).await?;
    let mismatch = approve_confirm(alice.cid, approve_id, false);
    let refused = ask(&mut alice.sink, &mut alice.stream, mismatch, granted).await?;
    assert!(refused.is_err(), "sealed on a mismatch");
    let retry = approve_confirm(alice.cid, approve_id, true);
    assert!(ask(&mut alice.sink, &mut alice.stream, retry, granted)
        .await?
        .is_err());
    // The new device opens nothing before its person confirmed.
    let early = join_grant(join_id, "AQ".into());
    let early = ask(&mut phone.sink, &mut phone.stream, early, |_| None::<()>).await?;
    assert!(early.unwrap_err().contains("confirm"));

    // A mismatch on the new device ends its pairing: no grant opens there.
    let (join_id, _, _, _) = answered(&mut alice, &mut phone, &drop_box, false).await?;
    let mismatch = join_confirm(join_id, false);
    assert!(ask(&mut phone.sink, &mut phone.stream, mismatch, confirmed)
        .await?
        .is_err());
    let late = join_grant(join_id, "AQ".into());
    assert!(
        ask(&mut phone.sink, &mut phone.stream, late, |_| None::<()>)
            .await?
            .is_err()
    );

    // An offer is answered once.
    let offer = ask(&mut phone.sink, &mut phone.stream, join_begin(), offered).await??;
    let first = approve_begin(alice.cid, &offer, offer.offer_b64.clone(), false);
    ask(&mut alice.sink, &mut alice.stream, first, approver_code).await??;
    let replay = approve_begin(alice.cid, &offer, offer.offer_b64.clone(), false);
    let replayed = ask(&mut alice.sink, &mut alice.stream, replay, approver_code).await?;
    assert!(replayed.is_err(), "a replayed offer was answered");

    // A confirmed pairing seals once.
    let (_, approve_id, _, _) = answered(&mut alice, &mut phone, &drop_box, false).await?;
    let confirm = approve_confirm(alice.cid, approve_id, true);
    ask(&mut alice.sink, &mut alice.stream, confirm, granted).await??;
    let twice = approve_confirm(alice.cid, approve_id, true);
    assert!(ask(&mut alice.sink, &mut alice.stream, twice, granted)
        .await?
        .is_err());
    Ok(())
}
