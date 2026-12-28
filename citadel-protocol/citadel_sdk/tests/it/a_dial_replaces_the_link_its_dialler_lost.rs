//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.3): an end holds a link parked
//! for a peer that lost it (its process ended, or its grace ran out). The peer signs in again and
//! dials; the key exchange it starts is signed by the identity and device the link was made
//! with, so the held link ends, once and reported, and the pair links again at once instead of
//! after the holder's grace.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{expire_server_hold, run_parked, End, PAST_GRACE, STEP_WITHIN};
    use crate::relay_pair::resign::{heal_runs_out, unresumed};
    use crate::unanswered_exchange::accept;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::atomic::Ordering;
    use std::sync::Arc;
    use std::time::Duration;

    /// Well inside the holder's grace, which stands still on its own clock, and inside the
    /// stage limit an unanswered exchange waits out (30s).
    const LINKED_WITHIN: Duration = Duration::from_secs(20);

    async fn until(what: &str, done: impl Fn() -> bool) {
        tokio::time::timeout(STEP_WITHIN, async {
            while !done() {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{what}"));
    }

    /// Loses its session and, its own grace over, the link it carried; signs in and dials.
    async fn loses_the_link_and_dials(end: End) -> Result<(), NetworkError> {
        end.proxy.refuse(true);
        end.proxy.cut();
        heal_runs_out(&end.state, &end.clock).await;
        end.clock.advance(PAST_GRACE);
        until("the carried link outlived its grace", || {
            unresumed(&end.state) == 1
        })
        .await;
        wait_for_peers().await;
        end.proxy.refuse(false);
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        let target = fresh
            .find_target(fresh.cid, end.usernames[1].clone())
            .await?;
        let dial = target.connect_to_peer_custom(
            citadel_sdk::prelude::default_session_security_settings(),
            UdpMode::Disabled,
            Default::default(),
        );
        let _link = tokio::time::timeout(LINKED_WITHIN, dial)
            .await
            .expect("the dial waited for the peer's grace")?;
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    /// Holds the link parked and accepts the peer's dial, as an application does.
    async fn holds_and_accepts(end: End) -> Result<(), NetworkError> {
        let mut held = end.rx;
        expire_server_hold(&end.server_clock, || end.cell.is_parked()).await;
        // The pair's first dials crossed: an offer of those is not the one to answer.
        end.state.offers.lock().unwrap().clear();
        wait_for_peers().await;
        until("the peer's dial was never put to this end", || {
            !end.state.offers.lock().unwrap().is_empty()
        })
        .await;
        let offer = end.state.offers.lock().unwrap().remove(0);
        let _ = accept(&end.remote, end.conn.cid, offer).await?;
        let ended = tokio::time::timeout(LINKED_WITHIN, held.next()).await;
        assert!(ended.expect("the held link went on").is_none());
        until("this end never got the new link", || {
            end.state.p2p_connect_success_count.load(Ordering::SeqCst) == 1
        })
        .await;
        assert_eq!(unresumed(&end.state), 1, "one disconnect, once");
        let named = end.state.p2p_disconnect_connections.lock().unwrap().clone();
        assert!(
            named.iter().all(Option::is_some),
            "a disconnect names no link"
        );
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_peer_that_lost_a_held_link_links_again_at_its_first_dial() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => loses_the_link_and_dials(end).await,
                    _ => holds_and_accepts(end).await,
                }
            })
        }))
        .await;
    }
}
