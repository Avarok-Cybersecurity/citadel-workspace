//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.1): when a peer's C2S session
//! ends involuntarily (its hold's grace expires on the server), the server marks the `Disconnect`
//! it sends the other end, and that end parks the link for its own grace instead of ending it: no
//! disconnect reaches its application, and what it sends waits. If the peer never comes back, the
//! link ends at the grace's end and the application sees exactly the one disconnect it would have
//! seen at once. A logout is not involuntary: the other end is told at once and never parks.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::server_teardown_notices;
    use crate::relay_pair::park::{expire_server_hold, run_parked, End, PAST_GRACE, STEP_WITHIN};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::Duration;

    /// How long a parked end is watched for a disconnect it must not report.
    const QUIET_FOR: Duration = Duration::from_secs(3);

    async fn cut_and_vanish(end: End) -> Result<(), NetworkError> {
        end.proxy.refuse(true);
        end.proxy.cut();
        // The other end confirms the park and its expiry; this end's heal never succeeds.
        wait_for_peers().await;
        Ok(())
    }

    async fn parks_then_expires(end: End) -> Result<(), NetworkError> {
        let cell = end.p2p.channel.p2p_path_cell();
        let (mut tx, mut rx) = end.p2p.channel.split();
        expire_server_hold(&end.server_clock, || cell.is_parked()).await;
        tokio::time::sleep(QUIET_FOR).await;
        assert!(cell.is_parked(), "the park ended by itself");
        assert_eq!(
            server_teardown_notices(&end.state),
            0,
            "a parked link reported its end"
        );
        // Accepted, and held: nothing is relayed to a route the server no longer holds.
        tx.send(SecBuffer::from(&b"held"[..])).await?;
        end.clock.advance(PAST_GRACE);
        let ended = tokio::time::timeout(STEP_WITHIN, rx.next()).await;
        assert!(ended
            .expect("the expired park never ended the link")
            .is_none());
        tokio::time::sleep(QUIET_FOR).await;
        assert_eq!(
            server_teardown_notices(&end.state),
            1,
            "one disconnect, once"
        );
        assert!(!cell.is_parked());
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_parks_until_its_peer_s_grace_ends_then_reports_one_disconnect() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => cut_and_vanish(end).await,
                    _ => parks_then_expires(end).await,
                }
            })
        }))
        .await;
    }

    async fn logs_out(end: End) -> Result<(), NetworkError> {
        end.conn.disconnect().await?;
        wait_for_peers().await;
        Ok(())
    }

    async fn told_at_once(end: End) -> Result<(), NetworkError> {
        let cell = end.p2p.channel.p2p_path_cell();
        tokio::time::timeout(STEP_WITHIN, async {
            while server_teardown_notices(&end.state) == 0 {
                assert!(!cell.is_parked(), "a logout parked the link");
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .expect("the logout was never reported");
        assert!(!cell.is_parked(), "a logout parked the link");
        wait_for_peers().await;
        Ok(())
    }

    /// The control for the mark: a logout ends the session on purpose, so nothing parks.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_logout_is_reported_at_once_and_never_parks() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => logs_out(end).await,
                    _ => told_at_once(end).await,
                }
            })
        }))
        .await;
    }
}
