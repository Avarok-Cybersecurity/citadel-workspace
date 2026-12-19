#![cfg(not(target_family = "wasm"))]
//! E1 and E7, the Migrate (SWAP.md §2): a client moves its session onto a new path while
//! numbered messages run both ways, make-before-break. The old path is the slower, as when a
//! client finds a better path, so frames sent on it before the cut are still on their way when
//! the new path's arrive: the reader must hold the new path's until the old one reached its
//! boundary.
//!
//! - E1: each message is echoed once and in order, wherever among them the cut falls (several
//!   points, both directions of the speed difference).
//! - E7: the old path ends with a FIN each way, never a reset, and cutting it afterwards costs
//!   the session nothing.
//!
//! Controls (applied, run red, reverted; never committed): E1, a cutover that switches as soon
//! as it knows the boundary, not once the old path reached it (`Cutover::switch_if_due`) → the
//! old path's last frames are lost; E7, a merge that drops the old path as the migrate arrives
//! (`MergedReader::migrate`) → both ends of the old path are reset.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::migrate_rig::{echoes, migrate_amid_traffic, migrate_to};
    use crate::common::journal_rig::{run, PATIENCE};
    use crate::common::link_kill::link_delay::{DelayProxy, End, Ends};
    use crate::common::link_kill::KillableProxy;
    use citadel_io::tokio;
    use citadel_sdk::test_common::localhost_link_policy;
    use std::time::Duration;

    const N: usize = 40;
    const EVERY: Duration = Duration::from_millis(3);
    /// One way, on the slower path.
    const SLOW: Duration = Duration::from_millis(60);

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_migrated_session_loses_and_duplicates_nothing() {
        run(localhost_link_policy(), |mut conn, rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            let slow = DelayProxy::start(rig.server_addr, SLOW).await;
            let fast = KillableProxy::start(rig.server_addr).await;
            migrate_to(&conn, slow.addr).await?;
            echoes(&mut tx, &mut rx, "on slow", 3).await?;
            let hops = [
                (fast.addr, ("a", 0)),
                (slow.addr, ("b", 17)),
                (fast.addr, ("c", 31)),
                (slow.addr, ("d", 5)),
                (fast.addr, ("e", 23)),
            ];
            for (to, (tag, at)) in hops {
                let traffic = (tag, N, at, EVERY);
                migrate_amid_traffic(&conn, (&mut tx, &mut rx), to, traffic).await?;
            }
            assert_eq!(
                (slow.count(), fast.count()),
                (3, 3),
                "a migrate dialled no path"
            );
            echoes(&mut tx, &mut rx, "after", 3).await?;
            conn.shutdown_kernel().await
        })
        .await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn the_old_path_closes_with_fin_not_reset() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            let slow = DelayProxy::start(rig.server_addr, SLOW).await;
            migrate_to(&conn, slow.addr).await?;
            let fast = KillableProxy::start(rig.server_addr).await;
            let traffic = ("m", N, N / 2, EVERY);
            migrate_amid_traffic(&conn, (&mut tx, &mut rx), fast.addr, traffic).await?;
            let ended = tokio::time::timeout(PATIENCE, slow.ended(1)).await;
            let ended = ended.expect("the old path never closed");
            let orderly = Ends {
                client: End::Fin,
                server: End::Fin,
            };
            assert_eq!(ended, vec![orderly], "the old path was reset");
            rig.proxy.cut();
            echoes(&mut tx, &mut rx, "after", 5).await?;
            let healed = tokio::time::timeout(PATIENCE / 30, rig.steps.recv()).await;
            assert!(healed.is_err(), "the session healed: {healed:?}");
            conn.shutdown_kernel().await
        })
        .await;
    }
}
