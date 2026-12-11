//! While an account's records move between agents, its ILM must have let go of the store: what it
//! writes late lands in the records that took the store's place.

use super::*;

#[tokio::test]
async fn nothing_is_written_once_every_ilm_stands_still() {
    let (alice, mut bob) = pair();
    let (hers, _his) = (host(&alice).await, host(&bob).await);
    for n in 0..5u8 {
        send(&hers, BOB, &[n]).await;
    }
    next(&mut bob.delivered).await;
    drop(hers);

    let still = alice.registry.stand_still().await;
    assert!(still.ended);
    assert_eq!(still.accounts, [ALICE]);
    let written = alice.io.writes.lock().len();
    citadel_io::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(alice.io.writes.lock().len(), written);
}

/// A sign-in meanwhile would load the records that are about to go.
#[tokio::test]
async fn an_ilm_asked_for_meanwhile_starts_afterwards() {
    let (alice, _bob) = pair();
    let still = alice.registry.stand_still().await;
    let mut starting = Box::pin(host(&alice));
    let early = citadel_io::time::timeout(Duration::from_millis(500), &mut starting).await;
    assert!(
        early.is_err(),
        "it loaded the store of an account on the move"
    );
    drop(still);
    assert_eq!(starting.await.cid, ALICE);
}
