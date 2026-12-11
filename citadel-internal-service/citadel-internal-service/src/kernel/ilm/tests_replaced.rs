//! A send that meets an ILM a reconnect replaced is given once to the new one, in its place
//! (sending.rs).

use super::*;
use crate::kernel::ilm::sending::Outgoing;

fn out(body: &[u8]) -> Outgoing {
    Outgoing {
        peer_cid: BOB,
        request_id: Uuid::new_v4(),
        message: body.to_vec(),
        security_level: SecurityLevel::Standard,
        hint: None,
    }
}

/// What reached Bob, waiting `PATIENCE` for `n` messages and a moment longer for any more.
async fn received(bob: &mut Account, n: usize) -> Vec<Vec<u8>> {
    let mut got = Vec::new();
    for _ in 0..n {
        got.push(next(&mut bob.delivered).await.message.to_vec());
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    while let Ok(extra) = bob.delivered.try_recv() {
        got.push(extra.message.to_vec());
    }
    got
}

/// An ILM a newer one has taken over from, while the account has none running: a reconnect
/// between its stop and its next start. Only a newer start makes the old one refuse.
async fn replaced(alice: &Account) -> Arc<registry::IlmHost> {
    let old = host(alice).await;
    alice.registry.stop(ALICE);
    host(alice).await;
    alice.registry.stop(ALICE);
    old
}

#[tokio::test]
async fn a_send_the_replaced_ilm_refused_goes_once_through_the_new_one() {
    let (alice, mut bob) = pair();
    let _b = host(&bob).await;
    let old = replaced(&alice).await;

    let registry = alice.registry.clone();
    let sent = tokio::spawn(async move {
        registry
            .send_through(ALICE, old, out(b"during the reconnect"))
            .await
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    host(&alice).await;

    assert_eq!(sent.await.expect("joined"), Ok(()));
    assert_eq!(
        received(&mut bob, 1).await,
        vec![b"during the reconnect".to_vec()]
    );
}

#[tokio::test]
async fn a_retried_send_keeps_its_place_before_one_sent_after_it() {
    let (alice, mut bob) = pair();
    let _b = host(&bob).await;
    let old = replaced(&alice).await;

    let (first, second) = (alice.registry.clone(), alice.registry.clone());
    let one = tokio::spawn(async move {
        let turn = first.turns.lock().entry(ALICE).or_default().clone();
        let _turn = turn.lock().await;
        first.send_through(ALICE, old, out(b"one")).await
    });
    tokio::time::sleep(Duration::from_millis(100)).await;
    let two = tokio::spawn(async move { second.send(ALICE, out(b"two")).await });
    tokio::time::sleep(Duration::from_millis(100)).await;
    host(&alice).await;

    assert_eq!(one.await.expect("joined"), Ok(()));
    assert_eq!(two.await.expect("joined"), Ok(()));
    assert_eq!(
        received(&mut bob, 2).await,
        vec![b"one".to_vec(), b"two".to_vec()]
    );
}

#[tokio::test]
async fn with_no_new_ilm_the_send_fails_and_nothing_is_sent() {
    let (alice, mut bob) = pair();
    let _b = host(&bob).await;
    let old = replaced(&alice).await;

    let refused = alice
        .registry
        .send_through(ALICE, old, out(b"nobody to take it"))
        .await;
    assert!(refused.expect_err("refused").contains("not signed in"));
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(bob.delivered.try_recv().is_err(), "something was sent");
}
