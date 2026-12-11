//! Every account signs its P2P key exchanges with its own key (the SDK's
//! `AccountManager::p2p_signing_key`), whatever it signed in with: two agents connect their
//! accounts P2P through a real in-process server, driven through the UI's request protocol.
//!
//! - Two password accounts are each Verified at the other end, under the fingerprint the other's
//!   agent reports as its own (`GetPeerIdentity`).
//!   Control: return `None` from `KexIdentityPort::sign` → both ends are Unverified.
//!   Control: leave `p2p_kex_signer` unset at Connect (requests/connect.rs) → both ends are
//!   Unverified.
//! - An identity account signs with the same account key, not with its identity key.
//!   Control: as the second above → the identity account's peer sees it Unverified.
//! - An agent that pinned another key for the peer refuses the connection, tells its window
//!   which key changed, and connects only after `AcceptPeerIdentityKey` names the new key.
//!   This is what a peer sees when an account connects from another device.
//!   Control: pin the presented key in `PinBook::record_change` (auto-accept) → the window is
//!   never told which key changed and this test fails (as do two `book_tests`).

use crate::identity;
use crate::support;

use citadel_identity::{base64url_encode, fingerprint_grouped, Identity};
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use identity::p2p::*;
use identity::*;
use parking_lot::Mutex;
use std::error::Error;
use std::sync::Arc;
use uuid::Uuid;

#[tokio::test]
async fn two_password_accounts_verify_each_other() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([31; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let mut alice = password_end(agent_a, &server, "alice").await?;
    let mut bob = password_end(agent_b, &server, "bob").await?;
    peer_register(&mut alice, &mut bob).await?;
    let [at_alice, at_bob] = connect(&mut alice, &mut bob).await?;

    let alice_fp = own_fingerprint(&mut alice, bob.cid).await?;
    let bob_fp = own_fingerprint(&mut bob, alice.cid).await?;
    assert_ne!(alice_fp, bob_fp, "each account has its own key");
    assert_eq!(at_alice, verified(&bob_fp));
    assert_eq!(at_bob, verified(&alice_fp));
    let at_alice = peer_identity(&mut alice, bob.cid).await?;
    assert_eq!(at_alice.peer_fingerprint, Some(bob_fp));
    assert_eq!(at_alice.pending_fingerprint, None);
    Ok(())
}

#[tokio::test]
async fn an_identity_account_signs_with_its_account_key() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([33; 32]))).await?;
    let (agent_a, _a) = spawn_identity_agent(&support::temp_store()).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let (mut alice, identity_fp) = identity_end(agent_a, &server, "alice").await?;
    let mut bob = password_end(agent_b, &server, "bob").await?;
    peer_register(&mut alice, &mut bob).await?;
    let [at_alice, at_bob] = connect(&mut alice, &mut bob).await?;

    let alice_fp = own_fingerprint(&mut alice, bob.cid).await?;
    assert_ne!(
        alice_fp,
        grouped(&identity_fp),
        "one key signs: the account's"
    );
    assert_eq!(at_bob, verified(&alice_fp));
    let bob_fp = own_fingerprint(&mut bob, alice.cid).await?;
    assert_eq!(at_alice, verified(&bob_fp));
    Ok(())
}

#[tokio::test]
async fn a_changed_key_is_refused_until_the_person_accepts_it() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = spawn_challenge_server(None, Arc::new(Mutex::new([32; 32]))).await?;
    let cid_of = citadel_sdk::types::user::username_to_cid;
    // Any other ML-DSA-65 key: the one bob's account presented from another device.
    let before = Identity::from_seed(&[99; 32]);
    let book = serde_json::json!([{
        "local_cid": cid_of("alice"),
        "peer_cid": cid_of("bob"),
        "key": base64url_encode(before.pk()),
        "pending": null,
    }]);
    let pins = Arc::new(PinnedBefore(Mutex::new(Some(serde_json::to_vec(&book)?))));
    let (agent_a, _a) = spawn_identity_agent_pinning(&support::temp_store(), pins).await?;
    let (agent_b, _b) = spawn_identity_agent(&support::temp_store()).await?;
    let mut alice = password_end(agent_a, &server, "alice").await?;
    let mut bob = password_end(agent_b, &server, "bob").await?;
    assert_eq!((alice.cid, bob.cid), (cid_of("alice"), cid_of("bob")));
    let bob_fp = own_fingerprint(&mut bob, alice.cid).await?;
    peer_register(&mut alice, &mut bob).await?;

    // The refused round: alice hears both the failure and which key changed, in either order.
    common::send(&mut alice.sink, dial(alice.cid, bob.cid)).await?;
    expect(&mut bob.stream, |r| {
        matches!(r, InternalServiceResponse::PeerConnectNotification(_)).then_some(())
    })
    .await?;
    common::send(&mut bob.sink, accept(bob.cid, alice.cid)).await?;
    let (mut refusal, mut changed) = (None, None);
    while refusal.is_none() || changed.is_none() {
        expect(&mut alice.stream, |r| match r {
            InternalServiceResponse::PeerConnectSuccess(_) => {
                panic!("connected under a changed key")
            }
            InternalServiceResponse::PeerConnectFailure(f) => {
                refusal = Some(f.message);
                Some(())
            }
            InternalServiceResponse::PeerIdentityKeyChangedNotification(n) => {
                changed = Some(n);
                Some(())
            }
            _ => None,
        })
        .await?;
    }
    let (refusal, changed) = (refusal.unwrap(), changed.unwrap());
    assert!(
        refusal.contains("identity key changed"),
        "refused as: {refusal}"
    );
    let before_fp = fingerprint_grouped(before.public_key());
    assert_eq!(changed.pinned_fingerprint, before_fp);
    assert_eq!(changed.presented_fingerprint, bob_fp);

    let request_id = Uuid::new_v4();
    common::send(
        &mut alice.sink,
        InternalServiceRequest::AcceptPeerIdentityKey {
            request_id,
            cid: alice.cid,
            peer_cid: bob.cid,
            fingerprint: before_fp,
        },
    )
    .await?;
    expect(&mut alice.stream, |r| matches!(r, InternalServiceResponse::PeerIdentityFailure(f) if f.request_id == Some(request_id)).then_some(())).await?;

    let request_id = Uuid::new_v4();
    common::send(
        &mut alice.sink,
        InternalServiceRequest::AcceptPeerIdentityKey {
            request_id,
            cid: alice.cid,
            peer_cid: bob.cid,
            fingerprint: changed.presented_fingerprint.clone(),
        },
    )
    .await?;
    let accepted = expect(&mut alice.stream, |r| match r {
        InternalServiceResponse::PeerIdentityKeyAccepted(a) if a.request_id == Some(request_id) => {
            Some(a)
        }
        _ => None,
    })
    .await?;
    assert_eq!(accepted.fingerprint, bob_fp);

    let [at_alice, _] = connect(&mut alice, &mut bob).await?;
    assert_eq!(at_alice, verified(&bob_fp));
    Ok(())
}
