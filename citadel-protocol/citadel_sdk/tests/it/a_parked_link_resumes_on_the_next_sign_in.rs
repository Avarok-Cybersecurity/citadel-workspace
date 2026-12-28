//! Reattach v3 for P2P (`docs/plans/zero-rtt-resumption/P2P.md` §6.2, §6.3): a client whose C2S
//! session ends involuntarily carries its links that resume by proof to its next session. Signed
//! in again within the grace, it resumes each through the server by proof: the other end, parked
//! meanwhile, admits it under the chain it issued, and both applications carry on over the
//! channels they had. Neither sees a disconnect, and no key exchange runs. A client that does not
//! sign in again within its grace ends the links it carried, and its application sees exactly one
//! disconnect for each.
//!
//! Over a real server and a real relayed link, with real ML-DSA-65 identity keys.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::half_open::{
        login_after_local_teardown, server_teardown_notices, standard, PASSWORD,
    };
    use crate::relay_pair::park::{expire_server_hold, run_parked, End, PAST_GRACE, STEP_WITHIN};
    use crate::relay_pair::resign::{heal_runs_out, joined_by_the_resume, next, unresumed};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::wait_for_peers;
    use citadel_types::proto::HeldResumes;
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::Duration;

    const FROM_THE_NEW_SESSION: &[u8] = b"from the new session";
    const FROM_THE_PARKED_END: &[u8] = b"from the parked end";
    async fn resigns_and_resumes(end: End) -> Result<(), NetworkError> {
        resigns_and_resumes_under(end, None).await
    }

    /// With `then`, the server routes every resume while the other end is told to hold, and is
    /// set to `then` before this end signs in again.
    async fn resigns_and_resumes_under(
        end: End,
        then: Option<HeldResumes>,
    ) -> Result<(), NetworkError> {
        if then.is_some() {
            end.resumes.set(HeldResumes::Always);
        }
        let (mut tx, mut rx) = (end.tx, end.rx);
        end.proxy.refuse(true);
        end.proxy.cut();
        // The other end parked, and the server's hold of this session expired.
        wait_for_peers().await;
        end.proxy.refuse(false);
        heal_runs_out(&end.state, &end.clock).await;
        if let Some(then) = then {
            end.resumes.set(then);
        }
        let fresh =
            login_after_local_teardown(&end.remote, &end.usernames[0], PASSWORD, standard(false))
                .await?;
        assert_eq!(
            fresh.cid, end.conn.cid,
            "a fresh sign-in keeps the account's CID"
        );
        tx.send(SecBuffer::from(FROM_THE_NEW_SESSION)).await?;
        let reply = next(&mut rx, "the parked end's reply").await;
        assert_eq!(reply.as_ref(), FROM_THE_PARKED_END);
        assert_eq!(
            server_teardown_notices(&end.state),
            0,
            "the resigning end reported its link's end"
        );
        wait_for_peers().await;
        drop(fresh);
        Ok(())
    }

    async fn parks_then_resumes(end: End) -> Result<(), NetworkError> {
        let (cell, mut tx, mut rx) = (end.cell, end.tx, end.rx);
        expire_server_hold(&end.server_clock, || cell.is_parked()).await;
        // Read once parked: a direct join the campaign completes before the cut is not the resume's.
        let joined = cell.routes_joined_by_proof().expect("resumes by proof");
        wait_for_peers().await;
        let got = next(&mut rx, "the resigning end's message").await;
        assert_eq!(got.as_ref(), FROM_THE_NEW_SESSION);
        assert!(!cell.is_parked(), "the resumed link is still parked");
        joined_by_the_resume(&cell, joined, "the parked end");
        tx.send(SecBuffer::from(FROM_THE_PARKED_END)).await?;
        assert_eq!(
            server_teardown_notices(&end.state),
            0,
            "a resumed link reported its end"
        );
        wait_for_peers().await;
        Ok(())
    }

    async fn resigns_and_stays_away(end: End) -> Result<(), NetworkError> {
        let mut rx = end.rx;
        end.proxy.refuse(true);
        end.proxy.cut();
        wait_for_peers().await;
        end.proxy.refuse(false);
        heal_runs_out(&end.state, &end.clock).await;
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(
            unresumed(&end.state),
            0,
            "a carried link ended before its grace"
        );
        end.clock.advance(PAST_GRACE);
        let ended = tokio::time::timeout(STEP_WITHIN, rx.next()).await;
        assert!(ended.expect("the carried link never ended").is_none());
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(unresumed(&end.state), 1, "one disconnect, once");
        wait_for_peers().await;
        Ok(())
    }

    async fn stays_parked(end: End) -> Result<(), NetworkError> {
        expire_server_hold(&end.server_clock, || end.cell.is_parked()).await;
        wait_for_peers().await;
        wait_for_peers().await;
        Ok(())
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_carried_link_nobody_takes_up_ends_once_at_the_grace() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => resigns_and_stays_away(end).await,
                    _ => stays_parked(end).await,
                }
            })
        }))
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_parked_link_resumes_by_proof_when_its_peer_signs_in_again() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => resigns_and_resumes(end).await,
                    _ => parks_then_resumes(end).await,
                }
            })
        }))
        .await;
    }

    /// What the server told a session while it routed every resume counts once it is set to
    /// route only the resumes it vouches for.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_session_told_to_hold_while_every_resume_was_routed_is_still_resumed_with() {
        run_parked(Arc::new(|end: End| {
            Box::pin(async move {
                match end.me {
                    0 => resigns_and_resumes_under(end, Some(HeldResumes::Vouched)).await,
                    _ => parks_then_resumes(end).await,
                }
            })
        }))
        .await;
    }
}
