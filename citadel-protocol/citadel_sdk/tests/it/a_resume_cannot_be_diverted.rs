#![cfg(not(target_family = "wasm"))]
//! A resume commits only on its client's sealed confirmation (reattach v3, DESIGN.md §4-5), so a
//! party that diverts or replays it gains nothing, and a path that loses the answer costs nothing.
//!
//! - A1/A2: the client's resume is kept from the server and replayed on a path the client does
//!   not hold. The server admits and answers it, but the replayer cannot confirm, so nothing
//!   commits; the client's next attempt resumes whole, and every frame arrives exactly once.
//! - The same replay after the client's next attempt was admitted (that attempt's answer held
//!   back, so it stays tentative) is refused as stale; the client's attempt after that resumes
//!   whole. Refusal is as safe an outcome for a replay as an answer nobody can confirm: both
//!   orders happen, since the replay and the client's retry race on a real network.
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

    /// The failed attempt's wait: the next attempt runs once the client's clock has moved by it,
    /// which only the test does.
    async fn failed_with(rig: &mut Rig, expected: HealFailure) -> std::time::Duration {
        match next_step(&mut rig.steps).await {
            HealStep::Failed {
                reason,
                next_retry_in: Some(wait),
                ..
            } if reason == expected => wait,
            other => panic!("expected a {expected:?} attempt, got {other:?}"),
        }
    }

    /// The diverted resume, which the server never saw.
    fn diverted(rig: &Rig) -> Vec<u8> {
        let frame = rig.proxy.tamper.captured().expect("no resume was diverted");
        assert!(
            frame[4..].starts_with(MAGIC_V3),
            "the heal did not resume by v3"
        );
        frame
    }

    /// The answer's variant (`ResumeAnswer`), then the refusal's (`ReattachRefusal`).
    const RESUMED: [u8; 4] = [0, 0, 0, 0];
    const REFUSED_STALE_ATTEMPT: [u8; 8] = [1, 0, 0, 0, 2, 0, 0, 0];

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
            let wait = failed_with(&mut rig, HealFailure::Interrupted).await;
            // The client's next attempt waits for its clock, moved only after the replay is
            // answered, so the replay reaches the server first. (Moved before, the retry raced
            // the replay and could be admitted first, which refuses the replay as stale: the
            // test below.)
            let answer = replay(&rig, &diverted(&rig)).await;
            assert_eq!(
                answer[16..20],
                RESUMED,
                "the replay was not admitted and answered"
            );
            rig.clock.advance(wait);
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            every_echo_once(&mut rx).await;
            conn.shutdown_kernel().await
        })
        .await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_diverted_resume_replayed_after_the_retry_is_refused_and_nothing_is_lost() {
        let policy = localhost_link_policy();
        run(policy, move |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            send_lose_and_cut(&rig, &mut tx, Edit::Divert).await?;
            let wait = failed_with(&mut rig, HealFailure::Interrupted).await;
            let frame = diverted(&rig);
            // The retry is admitted first; its answer is held back, so it stays tentative.
            rig.proxy.tamper.arm(Edit::DropAnswer);
            let mut applied = rig.proxy.tamper.watch_applied();
            let before = *applied.borrow();
            rig.clock.advance(wait);
            tokio::time::timeout(PATIENCE, applied.wait_for(|n| *n > before))
                .await
                .expect("the retry's answer was never held back")
                .unwrap();
            let answer = replay(&rig, &frame).await;
            assert_eq!(
                answer[16..24],
                REFUSED_STALE_ATTEMPT,
                "a replay older than the admitted retry was not refused as stale"
            );
            rig.clock.advance(policy.seal_deadline);
            let wait = failed_with(&mut rig, HealFailure::TimedOut).await;
            rig.clock.advance(wait);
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
            let wait = failed_with(&mut rig, HealFailure::TimedOut).await;
            rig.clock.advance(wait);
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            every_echo_once(&mut rx).await;
            conn.shutdown_kernel().await
        })
        .await;
    }
}
