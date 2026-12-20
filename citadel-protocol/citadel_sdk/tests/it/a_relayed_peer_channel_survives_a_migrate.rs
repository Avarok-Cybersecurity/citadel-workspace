#![cfg(not(target_family = "wasm"))]
//! E5, the Migrate (SWAP.md §2): two peers whose channel runs over the server relay each move
//! their C2S session onto a new path while numbered messages flow between them. The relay rides
//! the C2S sessions, so every message crosses a migrate: each arrives once and in order, and the
//! channel stays on the relay.
//!
//! No control of its own: the ordering it asserts is E1's, whose control covers the cutover; this
//! test adds the relayed route, which crosses two sessions' migrates at once.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::journal_rig::migrate_rig::migrate_session;
    use crate::common::link_kill::KillableProxy;
    use crate::relay_pair::pair::*;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_info, wait_for_peers};
    use std::sync::Arc;
    use std::time::Duration;

    const N: u32 = 60;
    const EVERY: Duration = Duration::from_millis(5);

    #[tokio::test(flavor = "multi_thread")]
    async fn a_relayed_channel_loses_nothing_while_both_peers_migrate() {
        let (server, server_addr) = server_info::<StackedRatchet>();
        let paths = [
            KillableProxy::start(server_addr).await,
            KillableProxy::start(server_addr).await,
        ];
        let to = [paths[0].addr, paths[1].addr];
        let peer: Peer = Arc::new(move |me, conn: PeerConnectSuccess<StackedRatchet>| {
            Box::pin(async move {
                let cell = conn.channel.p2p_path_cell();
                assert_eq!(cell.status().path, P2pPath::ServerRelay, "peer {me}");
                let session_cid = conn.remote.user().get_session_cid();
                let node = conn.remote.remote().clone();
                let (mut tx, mut rx) = conn.channel.split();
                let send = async {
                    for seq in 0..N {
                        tx.send(data(seq)).await.unwrap();
                        tokio::time::sleep(EVERY).await;
                    }
                    tx.send(end(N)).await.unwrap();
                };
                let moves = async {
                    tokio::time::sleep(EVERY * (N / 3)).await;
                    migrate_session(&node, session_cid, to[me]).await
                };
                let (_, received, moved) = tokio::join!(send, receive_in_order(&mut rx, me), moves);
                assert_eq!(moved, Ok(()), "peer {me} did not migrate");
                assert_eq!(received, N, "peer {me}");
                assert_eq!(cell.status().path, P2pPath::ServerRelay, "peer {me}");
                wait_for_peers().await;
            })
        });
        let observe: PathObserver = Arc::new(|_, _| {});
        run_pair_on(
            (server, server_addr),
            Some(black_hole_relay()),
            UdpMode::Disabled,
            peer,
            observe,
        )
        .await;
        assert_eq!(
            (paths[0].count(), paths[1].count()),
            (1, 1),
            "a migrate dialled no path"
        );
    }
}
