#![cfg(not(target_family = "wasm"))]
//! A reattach, and the server's answer to it, carry each end's count of the session's frames;
//! each end sends again what follows the other's count (`docs/c2s-journal.md`). A party that
//! reads inside the transport (whoever terminates its TLS, or anyone on a raw-TCP path) used to
//! be able to rewrite either count in flight: the session then carried on with a hole in it, the
//! frames between the true count and the written one never sent again, and nothing said so.
//!
//! Both counts are now sealed (reattach v3): the resume's in its proof, the answer's by its
//! encryption. A rewritten resume is refused, unsealed, which costs the client that path; a
//! rewritten answer is rejected by the client as a failed attempt. Either way the next attempt
//! resumes whole.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::{next_step, run, Rig, GROUP_HEADER, PATIENCE};
    use crate::common::link_kill::Edit;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::localhost_link_policy;
    use futures::StreamExt;
    use std::time::Duration;

    /// Messages sent while the link is dying.
    const N: usize = 20;
    /// How far the tamperer moves a count.
    const SKIP: u64 = 3;
    /// How long a run that lost frames is read for, to name what it lost.
    const LOOK: Duration = Duration::from_secs(15);

    fn msg(i: usize) -> String {
        format!("m{i}")
    }

    /// The echoes that arrive within [`LOOK`], to show what a healed session delivered.
    async fn echoes(rx: &mut PeerChannelRecvHalf<StackedRatchet>) -> Vec<String> {
        let mut got = Vec::new();
        while let Ok(Some(echo)) = tokio::time::timeout(LOOK, rx.next()).await {
            got.push(String::from_utf8_lossy(echo.as_ref()).into_owned());
        }
        got
    }

    /// Sends [`N`] messages and cuts the link once the side `withheld` names lost them all; the
    /// next link's reattach (or its answer) is rewritten by `edit`.
    async fn send_lose_and_cut(
        rig: &Rig,
        tx: &mut PeerChannelSendHalf<StackedRatchet>,
        down: bool,
        edit: Edit,
    ) -> Result<(), NetworkError> {
        let withhold = if down {
            &rig.proxy.withhold_down
        } else {
            &rig.proxy.withhold
        };
        withhold.arm(GROUP_HEADER.0, GROUP_HEADER.1);
        for i in 0..N {
            tx.send(SecBuffer::from(msg(i).as_bytes())).await?;
        }
        tokio::time::timeout(PATIENCE, withhold.withheld_at_least(N))
            .await
            .expect("the link never lost its frames");
        rig.proxy.tamper.arm(edit);
        let links = rig.proxy.count();
        rig.proxy.cut();
        rig.proxy.accepted(links + 1).await;
        Ok(())
    }

    /// Every echo, once and in order.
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

    /// A4 (F1): the client's count of the server's frames, raised in its resume, made the server
    /// skip the echoes it lost. Now the resume's proof no longer opens, so the server refuses it.
    /// That refusal is unsealed, so it costs the client this path only: its next attempt, on an
    /// untouched path, resumes whole.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_tampered_count_in_a_resume_is_refused() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            send_lose_and_cut(&rig, &mut tx, true, Edit::ClientReceived(SKIP)).await?;
            match next_step(&mut rig.steps).await {
                HealStep::Failed {
                    reason: HealFailure::RefusedUnsealed,
                    detail,
                    next_retry_in: Some(wait),
                } => {
                    assert!(detail.contains("ProofInvalid"), "{detail}");
                    rig.clock.advance(wait)
                }
                other => panic!(
                    "a rewritten resume was taken as {other:?}; the echoes that followed: {:?}",
                    echoes(&mut rx).await
                ),
            }
            assert_eq!(
                rig.proxy.tamper.applied(),
                1,
                "the resume was not rewritten"
            );
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            every_echo_once(&mut rx).await;
            conn.shutdown_kernel().await
        })
        .await;
    }

    /// A5 (F2): the server's count of the client's frames, raised in its answer, made the client
    /// skip the messages the link lost. Now the answer is sealed: the client rejects the altered
    /// one, never confirms it, and its next attempt (on an untouched path) sends every message
    /// again, once and in order.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_tampered_resumed_answer_is_ignored() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            send_lose_and_cut(&rig, &mut tx, false, Edit::AnswerReceived(SKIP)).await?;
            match next_step(&mut rig.steps).await {
                HealStep::Failed {
                    reason: HealFailure::AnswerInvalid,
                    next_retry_in: Some(wait),
                    ..
                } => rig.clock.advance(wait),
                other => panic!(
                    "a rewritten answer was taken as {other:?}; the echoes that followed: {:?}",
                    echoes(&mut rx).await
                ),
            }
            assert_eq!(
                rig.proxy.tamper.applied(),
                1,
                "the answer was not rewritten"
            );
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            every_echo_once(&mut rx).await;
            conn.shutdown_kernel().await
        })
        .await;
    }
}
