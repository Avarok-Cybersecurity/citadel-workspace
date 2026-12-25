#![cfg(not(target_family = "wasm"))]
//! Two SDK peers whose connection runs over the server relay (no direct path, no TURN) agree on a
//! datagram pair in band, take their seats on the SDK's own pair relay, and their unreliable
//! channel crosses it. A refused opening seat leaves the connection carrying its messages and no
//! pair; a renewal opens a new session in the same seat, which replaces the old and still carries.
//!
//! The seats stand in for what the workspace server grants (`PairIo`); the relay is a real
//! WebTransport endpoint keeping the edge's contract (`misc::pair_test_relay`). The end-to-end
//! test against the real edge is `datagram_pair_edge`.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::relay_pair::seat_run::{run, Case, SeatSource};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use std::sync::Arc;

    /// Seats on a fresh test relay, one pair per nonce.
    fn on_test_relay() -> SeatSource {
        let relay = Arc::new(TestRelay::start(EDGE_RULES));
        Arc::new(move |nonce, side| (relay.url(&nonce[..12], side), relay.trust.clone()))
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn the_unreliable_channel_crosses_a_datagram_pair() {
        let asked = run(
            Case {
                refuse_opening: false,
                life: (600, 480),
                channels: 1,
            },
            on_test_relay(),
        )
        .await;
        let openings: usize = asked.iter().flatten().filter(|r| r.is_none()).count();
        assert_eq!(
            openings, 1,
            "one opening seat between the two ends: {asked:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_refused_seat_leaves_the_connection_and_no_pair() {
        let asked = run(
            Case {
                refuse_opening: true,
                life: (600, 480),
                channels: 0,
            },
            on_test_relay(),
        )
        .await;
        let joins: usize = asked.iter().flatten().filter(|r| r.is_some()).count();
        assert_eq!(
            joins, 0,
            "no end joined a pair that was never agreed: {asked:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_renewal_replaces_the_session_in_the_same_seat_and_still_carries() {
        // Renewed at 80% of a 6 s token: about 5 s in.
        let asked = run(
            Case {
                refuse_opening: false,
                life: (6, 6),
                channels: 2,
            },
            on_test_relay(),
        )
        .await;
        let renewals: usize = asked.iter().flatten().filter(|r| r.is_some()).count();
        assert!(
            renewals >= 3,
            "the Loser joined, then each end asked again with the relay named: {asked:?}"
        );
    }
}
