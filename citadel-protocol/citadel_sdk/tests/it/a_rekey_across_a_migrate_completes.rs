#![cfg(not(target_family = "wasm"))]
//! E4, the Migrate (SWAP.md §2): a C2S rekey starts as the session moves. Its first packet leaves
//! on the old, slower path and the server's answer comes back on the new one, held until the old
//! path reached its boundary. The rekey completes, every message sent across the move is echoed
//! once and in order, and the next rekey goes through on the new path.
//!
//! Controls (applied, run red, reverted; never committed): the client's CUTOVER sealed under the
//! newest ratchet, not the one its resume named (`swap_cut::client_moves_to`) → the server cannot
//! open it once a rekey landed between the two, and the migrate never ends; a migrate that ends as
//! the client moves, before the server committed (`Migration::new` answering at once) → the next
//! migrate names a link the server has not issued yet and is refused.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::migrate_rig::{echoes, migrate_amid_traffic, migrate_to};
    use crate::common::journal_rig::{run, PATIENCE};
    use crate::common::link_kill::link_delay::DelayProxy;
    use crate::common::link_kill::KillableProxy;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::localhost_link_policy;
    use std::time::Duration;

    const N: usize = 40;
    const EVERY: Duration = Duration::from_millis(3);
    const SLOW: Duration = Duration::from_millis(60);

    /// The C2S ratchet's version after a rekey that went through (one that met another in flight
    /// is asked again).
    async fn rekeyed(
        conn: &CitadelClientServerConnection<StackedRatchet>,
    ) -> Result<u32, NetworkError> {
        let rekeyed = async {
            loop {
                if let Some(version) = conn.rekey().await? {
                    return Ok(version);
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::time::timeout(PATIENCE, rekeyed)
            .await
            .expect("the rekey never completed")
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_rekey_in_flight_across_a_migrate_completes() {
        run(localhost_link_policy(), |mut conn, mut rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            let mut version = rekeyed(&conn).await?;
            let mut paths = Vec::new();
            for tag in ["a", "b", "c", "d"] {
                let slow = DelayProxy::start(rig.server_addr, SLOW).await;
                migrate_to(&conn, slow.addr).await?;
                let fast = KillableProxy::start(rig.server_addr).await;
                let traffic = (tag, N, 0, EVERY);
                let moved = migrate_amid_traffic(&conn, (&mut tx, &mut rx), fast.addr, traffic);
                let (rekey, moved) = tokio::join!(rekeyed(&conn), moved);
                moved?;
                let rekeyed_to = rekey?;
                assert!(rekeyed_to > version, "the rekey moved nothing");
                version = rekeyed_to;
                paths.push((slow, fast));
            }
            assert!(rekeyed(&conn).await? > version, "no rekey after the moves");
            echoes(&mut tx, &mut rx, "after", 3).await?;
            let healed = tokio::time::timeout(PATIENCE / 30, rig.steps.recv()).await;
            assert!(healed.is_err(), "the session healed: {healed:?}");
            conn.shutdown_kernel().await
        })
        .await;
    }
}
