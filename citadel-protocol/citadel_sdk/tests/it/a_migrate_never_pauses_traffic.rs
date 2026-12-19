#![cfg(not(target_family = "wasm"))]
//! E3, the Migrate is make-before-break (SWAP.md §2): over paths with a 300 ms round trip, a
//! message every 10 ms keeps arriving while the session moves from one to the other. The new path
//! is dialled and answered while the old one carries the traffic, so the largest gap between two
//! echoes stays under one round trip. A break-then-make move (traffic stops while the new path is
//! set up) leaves a gap of at least one.
//!
//! Control (applied, run red, reverted; never committed): a pause of one round trip between the
//! writer's cut and its start on the new path (`swap_cut::client_moves_to`), as break-then-make
//! has → the largest gap exceeds the bound.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::migrate_rig::{echoes, migrate_amid_traffic, migrate_to};
    use crate::common::journal_rig::run;
    use crate::common::link_kill::link_delay::DelayProxy;
    use citadel_io::tokio;
    use citadel_sdk::test_common::localhost_link_policy;
    use std::time::Duration;

    const ONE_WAY: Duration = Duration::from_millis(150);
    const RTT: Duration = Duration::from_millis(300);
    const EVERY: Duration = Duration::from_millis(10);
    const N: usize = 150;

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_migrate_never_pauses_traffic() {
        run(localhost_link_policy(), |mut conn, rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            let first = DelayProxy::start(rig.server_addr, ONE_WAY).await;
            let second = DelayProxy::start(rig.server_addr, ONE_WAY).await;
            migrate_to(&conn, first.addr).await?;
            echoes(&mut tx, &mut rx, "on first", 2).await?;
            let traffic = ("m", N, N / 3, EVERY);
            let arrivals = migrate_amid_traffic(&conn, (&mut tx, &mut rx), second.addr, traffic);
            let arrivals = arrivals.await?;
            assert_eq!(second.count(), 1, "the migrate dialled no path");
            let gap = arrivals
                .windows(2)
                .map(|pair| pair[1] - pair[0])
                .max()
                .expect("no echoes");
            log::info!(target: "citadel", "The largest gap between echoes across the migrate: {gap:?}");
            assert!(gap < RTT, "the migrate paused traffic for {gap:?}");
            conn.shutdown_kernel().await
        })
        .await;
    }
}
