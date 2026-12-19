#![cfg(not(target_family = "wasm"))]
//! Stable first, then WebTransport (owner, 2026-12-18): a session signs in over its server's
//! WebSocket URL, then migrates onto one stream of a WebTransport session
//! (`MigratePath::WebTransport`), and later back home to its WebSocket (`MigratePath::Home`),
//! while numbered messages run both ways. A relay in front of the server's WebTransport counts
//! the datagrams, so the test sees which transport carried the traffic.
//!
//! - Every message is echoed once and in order across both moves; traffic crosses the relay
//!   while the session is on WebTransport and stops crossing it once the session is home.
//! - A server whose client read it as 0.12.15 is never migrated: the answer says so by name,
//!   and not one datagram reaches the WebTransport.
//! - A WebTransport whose certificate is not the pinned one is refused; the session stays on its
//!   WebSocket.
//!
//! Controls (applied, run red, reverted; never committed): `MigratePath::WebTransport` dialled
//! as `Home` (`session_migrate::dialer_for`) → nothing crosses the relay; no version gate in
//! `session_migrate::migrate` → the 0.12.15 answer is `Failed`, not `ServerPredatesMigrate`;
//! pinned hashes dialled with an accept-any verifier (`native_wt_connect::c2s_dial_path`) → the
//! other certificate is taken.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::migrate_rig::{
        echoes, migrate_onto_amid_traffic_then, migrate_outcome,
    };
    use crate::common::journal_rig::wt_migrate_rig::{run, WtRig};
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use std::time::Duration;

    const N: usize = 40;
    const EVERY: Duration = Duration::from_millis(3);

    /// Waits until nothing has crossed the relay for a while: the old WebTransport session's
    /// close has been carried.
    async fn relay_settles(rig: &WtRig) -> u64 {
        let mut seen = rig.relayed();
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let now = rig.relayed();
            if now == seen {
                return now;
            }
            seen = now;
        }
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_session_moves_onto_webtransport_and_home_losing_and_duplicating_nothing() {
        run(None, |mut conn, rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            echoes(&mut tx, &mut rx, "on the websocket", 3).await?;
            assert_eq!(rig.relayed(), 0, "the session started on WebTransport");

            let onto = rig.path(vec![rig.hash]);
            let traffic = ("wt", N, 13, EVERY);
            migrate_onto_amid_traffic_then(&conn, (&mut tx, &mut rx), onto, traffic, || {}).await?;
            let moved = rig.relayed();
            assert!(moved > 0, "the migrate dialled no WebTransport");
            echoes(&mut tx, &mut rx, "on webtransport", 10).await?;
            assert!(
                rig.relayed() >= moved + 20,
                "ten echoes on WebTransport crossed the relay {} times",
                rig.relayed() - moved
            );

            let traffic = ("home", N, 27, EVERY);
            let home = MigratePath::Home;
            migrate_onto_amid_traffic_then(&conn, (&mut tx, &mut rx), home, traffic, || {}).await?;
            let settled = relay_settles(&rig).await;
            echoes(&mut tx, &mut rx, "home again", 10).await?;
            assert_eq!(
                rig.relayed(),
                settled,
                "the session still rides WebTransport after it went home"
            );
            conn.shutdown_kernel().await
        })
        .await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_server_read_as_0_12_15_is_never_migrated() {
        run(Some((0, 12, 15)), |mut conn, rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            let outcome =
                migrate_outcome(conn.remote(), conn.cid, rig.path(vec![rig.hash])).await?;
            assert_eq!(outcome, Err(MigrateFailure::ServerPredatesMigrate));
            tokio::time::sleep(Duration::from_millis(500)).await;
            assert_eq!(rig.relayed(), 0, "a path was dialled for a 0.12.15 server");
            echoes(&mut tx, &mut rx, "still on the websocket", 5).await?;
            conn.shutdown_kernel().await
        })
        .await;
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_webtransport_with_another_certificate_is_refused_and_the_session_stays() {
        run(None, |mut conn, rig| async move {
            let (mut tx, mut rx) = conn.take_channel().unwrap().split();
            let outcome =
                migrate_outcome(conn.remote(), conn.cid, rig.path(vec![[7u8; 32]])).await?;
            assert!(
                matches!(outcome, Err(MigrateFailure::Failed(_))),
                "{outcome:?}"
            );
            assert!(rig.relayed() > 0, "the WebTransport was never dialled");
            let refused = relay_settles(&rig).await;
            echoes(&mut tx, &mut rx, "on the websocket", 5).await?;
            assert_eq!(rig.relayed(), refused, "traffic crossed a refused path");
            conn.shutdown_kernel().await
        })
        .await;
    }
}
