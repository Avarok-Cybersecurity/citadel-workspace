//! A queue an older build filled with receipts, probes, typing, presence and call keep-alives:
//! the next start lets them go, and the peer receives only what still means something, in the
//! order it was queued.
//!
//! Control: drop the `shed_what_an_older_build_queued` call in host.rs → Bob receives the
//! automatic frames too.

use super::automatic::tests::{call, fixture, layer, read_receipt};
use super::*;

#[tokio::test]
async fn the_next_start_lets_go_of_queued_automatic_frames_and_keeps_the_rest_in_order() {
    let (alice, mut bob) = pair();
    host(&bob).await;
    let reachable_bob = std::mem::take(&mut *alice.io.peer_registry.lock());
    let kept = [
        fixture("message"),
        fixture("edit"),
        call("CallEnd"),
        fixture("reaction"),
    ];
    let automatic = [
        fixture("typing"),
        fixture("ack-delivered"),
        read_receipt(),
        layer("CheckState"),
        call("CallHeartbeat"),
        layer("Online"),
    ];
    {
        let first = host(&alice).await;
        for (i, real) in kept.iter().enumerate() {
            send(&first, BOB, &automatic[i]).await;
            send(&first, BOB, real).await;
        }
        for frame in &automatic[kept.len()..] {
            send(&first, BOB, frame).await;
        }
    }
    alice.registry.stop(ALICE);

    *alice.io.peer_registry.lock() = reachable_bob;
    host(&alice).await;
    for expected in &kept {
        assert_eq!(&next(&mut bob.delivered).await.message, expected);
    }
    assert!(
        citadel_io::time::timeout(Duration::from_millis(1500), bob.delivered.recv())
            .await
            .is_err(),
        "an automatic frame or a repeat reached Bob"
    );
}
