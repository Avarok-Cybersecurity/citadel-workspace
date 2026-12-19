#![cfg(not(target_family = "wasm"))]
//! A link that dies carrying the session's `RESUME_KEY` (reattach v3, WIRE.md §4) heals.
//!
//! The client sends its per-session resume key at the connect SUCCESS, journaled on the primary
//! stream. A link that dies before that frame reaches the server leaves the server with no key to
//! check a v3 resume against, while the client already holds a v3 resumption. Until the server
//! has the key the session must still heal: the journal then delivers the key, and from there the
//! session resumes by v3 only.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::{next_step, run_dying_at, PATIENCE};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::localhost_link_policy;
    use futures::StreamExt;

    /// A keep-alive (`cmd_primary` 0) carrying the session's resume key.
    const RESUME_KEY: (u8, u8) = (0, 4);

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
    async fn a_link_lost_with_its_resume_key_still_heals() {
        let policy = localhost_link_policy();
        run_dying_at(policy, RESUME_KEY, |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            tokio::time::timeout(PATIENCE, rig.proxy.withhold.withheld())
                .await
                .expect("the resume key was never sent");
            rig.proxy.cut();
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            echoes(&mut tx, &mut rx, "after the key was lost").await?;
            // The key reached the server with the journal's resend: the next heal is by v3.
            rig.proxy.cut();
            assert_eq!(next_step(&mut rig.steps).await, HealStep::Reattached);
            echoes(&mut tx, &mut rx, "after a second cut").await?;
            conn.shutdown_kernel().await
        })
        .await;
    }
}
