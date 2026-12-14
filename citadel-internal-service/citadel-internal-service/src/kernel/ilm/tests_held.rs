//! A message to a peer whose devices no live link reaches is held by the server, in the peer
//! device's mailbox, and delivered from it when that device signs in (peer_mailbox.rs,
//! own_sync.rs). Bob is "signed out": his agent is not running while Alice sends.
//!
//! Controls, each failing `a_message_to_a_signed_out_peer_is_held_by_the_server`:
//! - `route` in peer_mailbox.rs answering `Hold` for an unlinked listed peer device (the old
//!   "no live link reaches it; its frames wait for one") → nothing is deposited;
//! - own_sync.rs taking only the account's own deposits (`item.from_cid == cid`) → Bob's agent
//!   never reads Alice's deposit, and nothing is delivered.

use super::acks_cases::chat;
use super::own_mailbox::{decode, is_frame};
use super::*;

/// Alice and Bob, with no link between them; each lists the other's one device, as a server
/// whose peers published their mailbox keys at sign-in does.
fn unlinked_pair() -> (Account, Account) {
    let (alice, bob) = pair();
    for account in [&alice, &bob] {
        account.io.linked.store(false, Ordering::SeqCst);
        account
            .io
            .mailbox
            .list_peer(account.io.peer, &[FIRST_DEVICE]);
    }
    *alice.io.peer_mailbox.lock() = Arc::downgrade(&bob.io.mailbox);
    *bob.io.peer_mailbox.lock() = Arc::downgrade(&alice.io.mailbox);
    (alice, bob)
}

/// The ILM frames `account` deposited for its peer's devices.
fn frames_for_peer(account: &Account) -> Vec<Vec<u8>> {
    let peer = account.io.peer;
    account
        .io
        .mailbox
        .for_others
        .lock()
        .iter()
        .filter(|(to, body, _)| *to == peer && is_frame(body))
        .map(|(_, body, _)| body.clone())
        .collect()
}

async fn until(what: &str, done: impl Fn() -> bool) {
    for _ in 0..200 {
        if done() {
            return;
        }
        citadel_io::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("{what}");
}

#[tokio::test]
async fn a_message_to_a_signed_out_peer_is_held_by_the_server() {
    let (mut alice, mut bob) = unlinked_pair();
    let a = host(&alice).await;
    send(&a, BOB, &chat("while-away")).await;

    until("nothing was deposited for Bob's device", || {
        !frames_for_peer(&alice).is_empty()
    })
    .await;
    let deposit = decode(&frames_for_peer(&alice)[0]).expect("an ILM frame");
    assert_eq!(deposit.to, FIRST_DEVICE, "not addressed to Bob's device");
    assert_eq!(
        deposit.about, None,
        "a peer's frame names no conversation of Alice's own"
    );
    until("the server was not said to hold it", || {
        alice.io.held.lock().as_slice() == [(BOB, vec!["while-away".to_string()])]
    })
    .await;

    // ILM retransmits about once a second; the server already holds the frame.
    citadel_io::time::sleep(Duration::from_secs(3)).await;
    let deposits = frames_for_peer(&alice);
    let distinct: std::collections::BTreeSet<&Vec<u8>> = deposits.iter().collect();
    assert_eq!(
        distinct.len(),
        deposits.len(),
        "a retransmission was deposited again"
    );
    assert_eq!(
        alice.io.held.lock().len(),
        1,
        "told twice that the server holds it"
    );

    // Bob signs in: his agent takes Alice's deposit, delivers it, and acknowledges it over
    // Alice's mailbox, so Alice learns it was delivered with no link either.
    let _b = host(&bob).await;
    let arrived = next(&mut bob.delivered).await;
    assert_eq!(
        (arrived.cid, arrived.peer_cid),
        (BOB, ALICE),
        "not from Alice"
    );
    assert_eq!(arrived.message, chat("while-away"));
    let (peer, ids) = citadel_io::time::timeout(PATIENCE, alice.acked.recv())
        .await
        .expect("Alice never learned it was delivered")
        .expect("channel open");
    assert_eq!((peer, ids), (BOB, vec!["while-away".to_string()]));
}

/// A deposit from an account that is not Bob's peer is dropped (`is_peer`), and so is one whose
/// frame names a sender other than its depositor.
#[tokio::test]
async fn a_deposit_from_a_stranger_is_not_taken() {
    let (alice, mut bob) = unlinked_pair();
    let stranger = 3003;
    let a = host(&alice).await;
    send(&a, BOB, &chat("unasked")).await;
    until("nothing was deposited for Bob's device", || {
        !frames_for_peer(&alice).is_empty()
    })
    .await;
    // Re-addressed as from an account Bob does not know.
    let body = frames_for_peer(&alice)[0].clone();
    bob.io.mailbox.deposit_from(stranger, FIRST_DEVICE, body);
    bob.io
        .mailbox
        .commit(FIRST_DEVICE, &[(ALICE, FIRST_DEVICE, u64::MAX)]);
    let _b = host(&bob).await;
    assert!(
        citadel_io::time::timeout(Duration::from_secs(2), bob.delivered.recv())
            .await
            .is_err(),
        "a stranger's deposit was delivered"
    );
}

/// A peer list the server did not answer for is not "not a peer": the deposit is left in the
/// mailbox and taken on the next round. Control: `is_peer` answering `false` on an error, as it
/// did, drops Alice's message for good.
#[tokio::test]
async fn a_deposit_survives_a_peer_list_that_was_not_read() {
    let (alice, mut bob) = unlinked_pair();
    let a = host(&alice).await;
    send(&a, BOB, &chat("despite-it")).await;
    until("nothing was deposited for Bob's device", || {
        !frames_for_peer(&alice).is_empty()
    })
    .await;
    bob.io.peer_list_fails.store(true, Ordering::SeqCst);
    let _b = host(&bob).await;
    let arrived = next(&mut bob.delivered).await;
    assert_eq!(arrived.message, chat("despite-it"));
    assert!(
        !bob.io.peer_list_fails.load(Ordering::SeqCst),
        "the failing read never happened"
    );
}

/// A member whose frames the server holds is not woken as well: each deposit is pushed to the
/// device, and a wake on top would push it twice. Control: drop the `held_by_mailbox` filter in
/// wake_io.rs and Bob is reported waiting.
#[tokio::test]
async fn a_member_the_server_holds_messages_for_is_not_woken_too() {
    use super::wake::WakePort;
    let (alice, _bob) = unlinked_pair();
    let a = host(&alice).await;
    send(&a, BOB, &chat("held")).await;
    until("nothing was deposited for Bob's device", || {
        !frames_for_peer(&alice).is_empty()
    })
    .await;
    let port = wake_io::AgentWakePort::new(ALICE, alice.io.clone(), a.rosters.clone());
    let waiting = port.unacked().await.expect("the queue is readable");
    assert!(
        waiting.is_empty(),
        "woken on top of the held message: {waiting:?}"
    );
}
