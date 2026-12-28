//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.3): both ends of a pair lost
//! their sessions and one signs in first. The server has no session of the peer to route its
//! resume to; the link stays parked, and resumes once the peer is back and presents its own. If the
//! peer never comes, the link ends when the grace is over, reported once.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{run_both_cut, End, PAST_GRACE, STEP_WITHIN};
    use crate::relay_pair::resign::{heal_runs_out, next, unresumed};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::Duration;

    /// Long past the server's word that the peer is not there (under a second).
    const ALONE_FOR: Duration = Duration::from_secs(3);

    fn says(end: usize) -> Vec<u8> {
        format!("over the carried link, from {end}").into_bytes()
    }

    async fn loses_its_session(end: &End) {
        end.proxy.refuse(true);
        end.proxy.cut();
        wait_for_peers().await;
        heal_runs_out(&end.state, &end.clock).await;
        // The server's hold ends too: it has no session of either end left.
        while end
            .state
            .p2p_disconnect_responses
            .lock()
            .unwrap()
            .is_empty()
            && !end.cell.is_parked()
        {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        end.server_clock.advance(PAST_GRACE);
        tokio::time::sleep(Duration::from_secs(1)).await;
        end.server_clock.advance(PAST_GRACE);
        tokio::time::sleep(Duration::from_secs(1)).await;
        wait_for_peers().await;
        end.proxy.refuse(false);
    }

    async fn returns_in_turn(end: End) -> Result<(), NetworkError> {
        loses_its_session(&end).await;
        let (mut tx, mut rx) = (end.tx, end.rx);
        let name = &end.usernames[end.me];
        if end.me == 1 {
            wait_for_peers().await;
        }
        let fresh =
            login_after_local_teardown(&end.remote, name, PASSWORD, standard(false)).await?;
        if end.me == 0 {
            tokio::time::sleep(ALONE_FOR).await;
            assert_eq!(
                unresumed(&end.state),
                0,
                "the link ended while its peer was away"
            );
            wait_for_peers().await;
        }
        tx.send(SecBuffer::from(says(end.me))).await?;
        let got = next(&mut rx, "the peer's message over the carried link").await;
        assert_eq!(got.as_ref(), says(1 - end.me).as_slice());
        assert_eq!(unresumed(&end.state), 0, "an end was told its link ended");
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    async fn one_never_returns(end: End) -> Result<(), NetworkError> {
        loses_its_session(&end).await;
        if end.me == 0 {
            let mut rx = end.rx;
            let name = &end.usernames[0];
            let fresh =
                login_after_local_teardown(&end.remote, name, PASSWORD, standard(false)).await?;
            tokio::time::sleep(ALONE_FOR).await;
            assert_eq!(unresumed(&end.state), 0, "the link ended before its grace");
            end.clock.advance(PAST_GRACE);
            let ended = tokio::time::timeout(STEP_WITHIN, rx.next()).await;
            assert!(ended.expect("the link outlived its grace").is_none());
            tokio::time::sleep(Duration::from_millis(500)).await;
            assert_eq!(unresumed(&end.state), 1, "one disconnect, once");
            drop(fresh);
        }
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_resumes_when_its_peer_returns_later() {
        run_both_cut(Arc::new(|end: End| Box::pin(returns_in_turn(end)))).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_link_whose_peer_never_returns_ends_with_the_grace() {
        run_both_cut(Arc::new(|end: End| Box::pin(one_never_returns(end)))).await;
    }
}
