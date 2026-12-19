#![cfg(not(target_family = "wasm"))]
//! E2, the Migrate (SWAP.md §2): the old path dies while it still carries frames sent before the
//! cut, so neither end can read up to the other's boundary on it. Each asks for a REWIND over the
//! new path from what it counted, and the other sends a mark and every frame after it again: the
//! messages lost with the old path arrive once and in order, and the session never heals.
//!
//! Control (applied, run red, reverted; never committed): a REWIND answered with nothing, no mark
//! and no frames (`MergedReader::resend_after`) → the lost messages never arrive.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::migrate_rig::{echoes, migrate_amid_traffic_then, migrate_to};
    use crate::common::journal_rig::{run, PATIENCE};
    use crate::common::link_kill::link_delay::DelayProxy;
    use crate::common::link_kill::KillableProxy;
    use citadel_io::tokio;
    use citadel_sdk::test_common::localhost_link_policy;
    use std::time::Duration;

    const N: usize = 60;
    const EVERY: Duration = Duration::from_millis(3);
    /// One way, on the path that dies: frames sent on it in the last 60 ms are still on it.
    const SLOW: Duration = Duration::from_millis(60);

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn frames_lost_with_the_old_path_are_sent_again_over_the_new() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            let mut paths = Vec::new();
            for (tag, at) in [("a", 10), ("b", 30), ("c", 50)] {
                let dying = DelayProxy::start(rig.server_addr, SLOW).await;
                migrate_to(&conn, dying.addr).await?;
                echoes(&mut tx, &mut rx, &format!("{tag}-before"), 3).await?;
                let next = KillableProxy::start(rig.server_addr).await;
                let traffic = (tag, N, at, EVERY);
                let dies = || dying.cut();
                migrate_amid_traffic_then(&conn, (&mut tx, &mut rx), next.addr, traffic, dies)
                    .await?;
                paths.push(next);
            }
            echoes(&mut tx, &mut rx, "after", 3).await?;
            let healed = tokio::time::timeout(PATIENCE / 30, rig.steps.recv()).await;
            assert!(healed.is_err(), "the session healed: {healed:?}");
            conn.shutdown_kernel().await
        })
        .await;
    }
}
