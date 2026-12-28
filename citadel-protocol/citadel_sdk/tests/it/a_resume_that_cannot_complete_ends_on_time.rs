//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.3): a resume that cannot
//! complete ends within its own bound.
//!
//! - The server refuses to route it (the peer has no session): the resuming end stops waiting
//!   at once, not at the stage timeout, and keeps the link for a peer that returns
//!   (`a_carried_link_waits_for_a_peer_that_returns_later`). When none has by the end of the
//!   grace, its application sees the link's one disconnect.
//! - The peer answers it but its confirmation is lost: the peer gives it up at the seal deadline,
//!   on its own clock, ends the link and tells the resuming end, whose link ends too.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{login_after_local_teardown, standard, PASSWORD};
    use crate::relay_pair::park::{expire_server_hold, run_parked, End, STEP_WITHIN};
    use crate::relay_pair::resign::{heal_runs_out, unresumed};
    use citadel_io::tokio;
    use citadel_proto::test_hooks::p2p_resume::{misrelay_p2p_resume, Misrelay};
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    /// The parked end's clock moves this far per tick while it waits for a confirmation: small
    /// against the test policy's 10 s seal deadline.
    const TICK: Duration = Duration::from_secs(1);
    /// At most this many ticks: well past the seal deadline, well short of the 300 s grace.
    const TICKS: u32 = 120;

    /// Cuts this end off and signs it in again once its peer has parked (and, for `refused`,
    /// gone): the instant it signed in.
    async fn resigns(
        end: &End,
    ) -> Result<(Instant, CitadelClientServerConnection<StackedRatchet>), NetworkError> {
        end.proxy.refuse(true);
        end.proxy.cut();
        wait_for_peers().await;
        end.proxy.refuse(false);
        heal_runs_out(&end.state, &end.clock).await;
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        Ok((Instant::now(), fresh))
    }

    async fn resume_refused_by_the_server(end: End) -> Result<(), NetworkError> {
        let (signed_in, fresh) = resigns(&end).await?;
        // Held on this end's own clock: a resume still waiting for its answer would have no grace.
        tokio::time::timeout(STEP_WITHIN, async {
            while unresumed(&end.state) == 0 {
                tokio::time::sleep(Duration::from_millis(50)).await;
                end.clock.advance(TICK);
            }
        })
        .await
        .expect("the link outlived its grace");
        let waited = signed_in.elapsed();
        assert!(
            waited < P2P_STAGE_TIMEOUT,
            "the resuming end waited {waited:?} for a resume the server refused to route"
        );
        assert_eq!(unresumed(&end.state), 1, "one disconnect, once");
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    async fn parks_then_signs_out(end: End) -> Result<(), NetworkError> {
        expire_server_hold(&end.server_clock, || end.cell.is_parked()).await;
        end.conn.disconnect().await?;
        wait_for_peers().await;
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_resume_the_server_will_not_route_ends_with_its_grace() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => resume_refused_by_the_server(end).await,
                    _ => parks_then_signs_out(end).await,
                }
            })
        }))
        .await;
    }

    async fn confirmation_lost(end: End) -> Result<(), NetworkError> {
        misrelay_p2p_resume(end.conn.cid, Misrelay::LoseConfirm);
        let (_, fresh) = resigns(&end).await?;
        let mut rx = end.rx;
        let ended = tokio::time::timeout(STEP_WITHIN, rx.next()).await;
        assert!(
            ended.expect("the resuming end was never told").is_none(),
            "the link carried a message"
        );
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    /// Moves its own clock on until its link ends, never as far as its grace.
    async fn gives_up_at_the_seal_deadline(end: End) -> Result<(), NetworkError> {
        let mut rx = end.rx;
        expire_server_hold(&end.server_clock, || end.cell.is_parked()).await;
        wait_for_peers().await;
        let mut ticks = 0;
        let ended = tokio::time::timeout(STEP_WITHIN, async {
            loop {
                tokio::select! {
                    next = rx.next() => return next,
                    () = tokio::time::sleep(Duration::from_millis(100)) => {}
                }
                if ticks < TICKS {
                    end.clock.advance(TICK);
                    ticks += 1;
                }
            }
        })
        .await;
        assert!(
            ended
                .expect("the unconfirmed resume held the link past its seal deadline")
                .is_none(),
            "the link carried a message"
        );
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_resume_answered_but_never_confirmed_ends_at_the_seal_deadline() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => confirmation_lost(end).await,
                    _ => gives_up_at_the_seal_deadline(end).await,
                }
            })
        }))
        .await;
    }
}
