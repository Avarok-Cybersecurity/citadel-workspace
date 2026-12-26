#![cfg(not(target_family = "wasm"))]
//! B5: the resume link rotates on every rekey (DESIGN.md §3 "Rotate", §5). The server sends
//! `RESUME_CHALLENGE` sealed under the new version, the client derives the same link and
//! acknowledges it, and the link before it stays good only until that acknowledgement.
//!
//! - N rekeys carry N rotations, each acknowledged, and a heal after them still resumes: both
//!   ends derived the same link N times.
//! - A path that dies carrying the rotation leaves the client on the previous link; its resume
//!   over that link is admitted, not taken for theft.
//!
//! Controls: rotate only at connect (no `server_rotates`) → no rotation passes; retire the old
//! link at send instead of at the acknowledgement → the honest resume is refused as theft.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::{next_step, run, PATIENCE};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::localhost_link_policy;
    use futures::StreamExt;

    /// A keep-alive (`cmd_primary` 0) carrying the next link, and the client's acknowledgement.
    const ROTATION: (u8, u8) = (0, 5);
    const ROTATION_ACK: (u8, u8) = (0, 6);
    const REKEYS: usize = 3;

    async fn echoes(
        tx: &mut PeerChannelSendHalf<StackedRatchet>,
        rx: &mut PeerChannelRecvHalf<StackedRatchet>,
        text: &str,
    ) -> Result<(), NetworkError> {
        tx.send(SecBuffer::from(text.as_bytes())).await?;
        let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
        let echo = echo.expect("no echo").expect("the channel ended");
        assert_eq!(String::from_utf8_lossy(echo.as_ref()), text);
        Ok(())
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn the_challenge_rotates_on_every_rekey() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            rig.proxy.withhold_down.observe(ROTATION.0, ROTATION.1);
            rig.proxy.withhold.observe(ROTATION_ACK.0, ROTATION_ACK.1);
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            for n in 1..=REKEYS {
                assert!(conn.rekey().await?.is_some(), "rekey {n} did not run");
                let acked = rig.proxy.withhold.seen_at_least(n);
                tokio::time::timeout(PATIENCE, acked)
                    .await
                    .unwrap_or_else(|_| panic!("rotation {n} was never sent and acknowledged"));
            }
            rig.proxy.withhold_down.seen_at_least(REKEYS).await;
            rig.proxy.cut();
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            echoes(&mut tx, &mut rx, "after the rotations").await?;
            conn.shutdown_kernel().await
        })
        .await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_resume_over_the_unacknowledged_link_is_admitted() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            rig.proxy.withhold_down.arm(ROTATION.0, ROTATION.1);
            let lost = rig.proxy.withhold_down.withheld();
            tokio::select! {
                rekeyed = conn.rekey() => { let _ = rekeyed?; }
                () = lost => {}
            }
            tokio::time::timeout(PATIENCE, rig.proxy.withhold_down.withheld())
                .await
                .expect("the rotation was never sent");
            rig.proxy.cut();
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            echoes(&mut tx, &mut rx, "over the previous link").await?;
            conn.shutdown_kernel().await
        })
        .await;
    }
}
