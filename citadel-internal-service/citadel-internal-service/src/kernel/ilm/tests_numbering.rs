//! Messages are numbered so that an agent that ends at any moment leaves no number behind that
//! a peer would wait for (intersession-layer-messaging `numbering.rs`).

use super::*;

/// Whatever is sent -- a message, a receipt, an edit, a reaction -- goes to the peer and to the
/// account's other devices, and each of those rows is in the store before the count of it is.
#[tokio::test]
async fn a_message_is_saved_before_its_number_is() {
    let (alice, _bob) = pair();
    let a = host(&alice).await;
    alice.io.writes.lock().clear();
    send(&a, BOB, b"hello").await;
    a.to_own_devices(BOB, b"read".to_vec()).await.expect("sent");

    let writes = alice.io.writes.lock().clone();
    let first = |part: &str| writes.iter().position(|key| key.contains(part));
    let (row, count) = (first("outbound"), first("next_unique_id"));
    assert!(row.is_some() && count.is_some(), "{writes:?}");
    assert!(row < count, "the number was saved first: {writes:?}");
}

/// A send can still hold the ILM of a session that ended while the next session's is up. Both
/// write one store, so only the newer one gives out numbers; the caller hears of it.
#[tokio::test]
async fn a_replaced_ilm_gives_out_no_numbers() {
    let (alice, mut bob) = pair();
    let old = host(&alice).await;
    alice.registry.stop(ALICE);
    let new = host(&alice).await;
    let _b = host(&bob).await;

    let refused = old
        .send(
            BOB,
            Uuid::new_v4(),
            b"through the old one".to_vec(),
            SecurityLevel::Standard,
            None,
        )
        .await;
    assert!(refused.is_err(), "two ILMs number one account's messages");
    send(&new, BOB, b"through the new one").await;
    assert_eq!(
        next(&mut bob.delivered).await.message.to_vec(),
        b"through the new one"
    );
}

/// A store that stops answering cannot hold the account's messaging in "starting" for good: the
/// start gives up, and a send is told why.
#[tokio::test]
async fn a_start_whose_store_never_answers_fails_and_says_why() {
    let (alice, _bob) = pair();
    alice.io.store_hangs.store(true, Ordering::SeqCst);
    let started = tokio::time::timeout(
        QUICK.start_limit * 3,
        alice.registry.ensure(ALICE, alice.io.clone()),
    )
    .await
    .expect("the start gave up in time");
    assert!(matches!(started, Err(registry::StartError::TimedOut(_))));
    let why = alice.registry.start_failure(ALICE).expect("a reason");
    assert!(why.contains("did not answer"), "{why}");

    alice.io.store_hangs.store(false, Ordering::SeqCst);
    host(&alice).await;
    assert_eq!(alice.registry.start_failure(ALICE), None);
}
