#![cfg(not(target_family = "wasm"))]
//! A reattach, and the server's answer to it, carry each end's count of the session's frames;
//! each end sends again what follows the other's count (`docs/c2s-journal.md`). A party that
//! reads inside the transport (whoever terminates its TLS, or anyone on a raw-TCP path) used to
//! be able to rewrite either count in flight: the session then carried on with a hole in it, the
//! frames between the true count and the written one never sent again, and nothing said so.
//!
//! Both counts are now sealed: the reattach's in its proof, the answer's in a seal of its own.
//! A rewritten reattach is refused, and the client signs in afresh; a rewritten answer is
//! rejected by the client as a failed attempt, and the next one reattaches whole.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::{
        heal_ends, next_step, run, signs_in_afresh, Rig, GROUP_HEADER, PATIENCE,
    };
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

    /// F1: the client's count of the server's frames, raised in its reattach, made the server
    /// skip the echoes it lost. Now the reattach's proof no longer opens.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_reattach_whose_count_was_raised_in_flight_is_refused() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            send_lose_and_cut(&rig, &mut tx, true, Edit::ClientReceived(SKIP)).await?;
            let end = heal_ends(&mut rig).await;
            assert_eq!(
                rig.proxy.tamper.applied(),
                1,
                "the reattach was not rewritten"
            );
            if end
                != (HealStep::Refused {
                    reason: ReattachRefusal::ProofInvalid,
                })
            {
                panic!(
                    "a rewritten reattach ended its heal {end:?}; the echoes that followed: {:?}",
                    echoes(&mut rx).await
                );
            }
            signs_in_afresh(&conn, &rig).await?;
            conn.shutdown_kernel().await
        })
        .await;
    }

    /// F2: the server's count of the client's frames, raised in its answer, made the client skip
    /// the messages the link lost. Now the client rejects the answer, and its next attempt (on an
    /// untouched path) sends every one of them again, once and in order.
    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn an_answer_whose_count_was_raised_in_flight_is_rejected_and_nothing_is_lost() {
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
            for i in 0..N {
                let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
                let echo = echo.unwrap_or_else(|_| panic!("no echo of {}", msg(i)));
                assert_eq!(
                    String::from_utf8_lossy(echo.expect("the channel ended").as_ref()),
                    msg(i),
                    "a message arrived twice, early, or not at all"
                );
            }
            conn.shutdown_kernel().await
        })
        .await;
    }
}
