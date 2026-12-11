//! An expiry receipt in this device's own mailbox is let go as it is taken in: before, nothing
//! kept it, and the mailbox was acked past nothing after it again.

use super::absorb;
use crate::kernel::multipath::live::split::Split;
use crate::kernel::multipath::server_path_tests::{dev, local};
use crate::kernel::multipath::wake_expiry_tests::{
    alice_woke_sleeping_bob, server, HOUR_MS, SERVER_KEEPS_MS,
};
use citadel_multipath::memory::MemClock;

// Control: drop the `keep_expired` call in absorb.rs -> the receipt stays in Alice's mailbox.
#[tokio::test]
async fn a_receipt_for_a_wake_nobody_took_does_not_hold_the_senders_mailbox() {
    local(async {
        let clock = MemClock::default();
        let server = server(clock.clone());
        let mut alice = alice_woke_sleeping_bob(&server, &clock).await;
        // A day and an hour on: the wake expired, its tombstone went out, and the server, purging
        // as it took the tombstone, left Alice a receipt for the wake.
        for _ in 0..=(SERVER_KEEPS_MS / HOUR_MS) {
            clock.advance(HOUR_MS);
            let _ = alice.tick().await;
        }
        assert_eq!(
            server.store.len(dev(1)),
            1,
            "the receipt waits in her mailbox"
        );

        let taken = alice.fetch_mailbox().await.expect("take");
        assert_eq!(taken.expired.len(), 1);
        let mut arrived = Split::default();
        absorb(1, &mut alice, &mut arrived, taken).await;
        assert_eq!(
            server.store.len(dev(1)),
            0,
            "let go, so her mailbox is acked past it"
        );
        assert_eq!(
            arrived.take_windows().expired.len(),
            1,
            "and the windows still hear of it"
        );
    })
    .await;
}
