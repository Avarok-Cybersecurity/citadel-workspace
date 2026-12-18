#![cfg(not(target_family = "wasm"))]
//! A resume commits only on its client's sealed confirmation (reattach v3, DESIGN.md §4-5), so a
//! party that diverts or replays it gains nothing, and a path that loses the answer costs nothing.
//!
//! - A1/A2: the client's resume is kept from the server and replayed on a path the client does
//!   not hold. The server admits and answers it, but the replayer cannot confirm, so nothing
//!   commits; the client's next attempt resumes whole, and every frame arrives exactly once.
//! - B4: the server's answer is lost. The client retries over the same chain link, which was
//!   never consumed, and that is not taken for theft.
//!
//! Controls: commit at admission (offer the stream in `v3::serve` before the confirmation) → the
//! replayed path takes the session's pipe and the echoes stop; consume the link at admission
//! (commit in `admit`) → the retry is refused and the heal ends.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::{next_step, run, Rig, GROUP_HEADER, PATIENCE};
    use crate::common::link_kill::Edit;
    use citadel_io::tokio;
    use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::localhost_link_policy;
    use futures::StreamExt;

    const N: usize = 12;
    const MAGIC_V3: &[u8; 16] = b"citadel-reattac3";

    fn msg(i: usize) -> String {
        format!("d{i}")
    }

    /// Sends [`N`] messages the server never receives, arms `edit` for the next link, and cuts.
    async fn send_lose_and_cut(
        rig: &Rig,
        tx: &mut PeerChannelSendHalf<StackedRatchet>,
        edit: Edit,
    ) -> Result<(), NetworkError> {
        rig.proxy.withhold.arm(GROUP_HEADER.0, GROUP_HEADER.1);
        for i in 0..N {
            tx.send(SecBuffer::from(msg(i).as_bytes())).await?;
        }
        tokio::time::timeout(PATIENCE, rig.proxy.withhold.withheld_at_least(N))
            .await
            .expect("the link never lost its frames");
        rig.proxy.tamper.arm(edit);
        rig.proxy.cut();
        Ok(())
    }

    async fn every_echo_once(rx: &mut PeerChannelRecvHalf<StackedRatchet>) {
        for i in 0..N {
            let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
            let echo = echo.unwrap_or_else(|_| panic!("no echo of {}", msg(i)));
            assert_eq!(
                String::from_utf8_lossy(echo.expect("the channel ended").as_ref()),
                msg(i),
                "a message arrived twice, early, or not at all"
            );
        }
    }

    /// The failed attempt's wait, after which the next attempt runs.
    async fn failed_with(rig: &mut Rig, expected: HealFailure) {
        match next_step(&mut rig.steps).await {
            HealStep::Failed {
                reason,
                next_retry_in: Some(wait),
                ..
            } if reason == expected => rig.clock.advance(wait),
            other => panic!("expected a {expected:?} attempt, got {other:?}"),
        }
    }

    /// Replays `frame` on a path of its own and returns the server's answer's body.
    async fn replay(rig: &Rig, frame: &[u8]) -> Vec<u8> {
        let mut path = tokio::net::TcpStream::connect(rig.proxy.addr)
            .await
            .unwrap();
        path.write_all(frame).await.unwrap();
        // The server may speak first on a new path (its first-packet signal): not the answer.
        for _ in 0..4 {
            let mut len = [0u8; 4];
            let read = tokio::time::timeout(PATIENCE, path.read_exact(&mut len)).await;
            read.expect("no answer to the replay").unwrap();
            let mut body = vec![0u8; u32::from_be_bytes(len) as usize];
            path.read_exact(&mut body).await.unwrap();
            if body.starts_with(MAGIC_V3) {
                return body;
            }
        }
        panic!("the server never answered the replay")
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_diverted_resume_replayed_elsewhere_never_commits_and_nothing_is_lost() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            send_lose_and_cut(&rig, &mut tx, Edit::Divert).await?;
            failed_with(&mut rig, HealFailure::Interrupted).await;
            // The client's next attempt waits on its clock, which only this test moves: the
            // replay reaches the server first.
            let frame = rig.proxy.tamper.captured().expect("no resume was diverted");
            assert!(
                frame[4..].starts_with(MAGIC_V3),
                "the heal did not resume by v3"
            );
            let answer = replay(&rig, &frame).await;
            assert_eq!(
                answer[16..20],
                [0, 0, 0, 0],
                "the replay was not admitted and answered"
            );
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            every_echo_once(&mut rx).await;
            conn.shutdown_kernel().await
        })
        .await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_lost_resumed_answer_does_not_look_like_theft() {
        let policy = localhost_link_policy();
        run(policy, move |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            send_lose_and_cut(&rig, &mut tx, Edit::DropAnswer).await?;
            let mut applied = rig.proxy.tamper.watch_applied();
            tokio::time::timeout(PATIENCE, applied.wait_for(|n| *n == 1))
                .await
                .expect("the answer was never dropped")
                .unwrap();
            rig.clock.advance(policy.seal_deadline);
            failed_with(&mut rig, HealFailure::TimedOut).await;
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            every_echo_once(&mut rx).await;
            conn.shutdown_kernel().await
        })
        .await;
    }
}
