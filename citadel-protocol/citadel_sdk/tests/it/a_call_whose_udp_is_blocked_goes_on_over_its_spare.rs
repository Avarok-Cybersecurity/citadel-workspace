//! A call on a direct route gets a spare by itself: a relayed route both ends reach over TCP,
//! open and carrying nothing. When the network stops passing UDP, at addresses that stay, the call
//! leaves the direct route long before that route's idle limit and goes on over the spare, never
//! over the server relay.
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_call_whose_udp/)' --run-ignored all --no-capture`.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", unix))]
mod tests {
    use crate::coturn::{Coturn, PASSWORD, USER};
    use crate::relay_pair::moves::*;
    use crate::relay_pair::pair::*;
    use citadel_io::tokio;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_info, wait_for_peers};
    use std::sync::Arc;
    use std::time::Duration;

    /// Half the time after which the route would have been given up without a call.
    const LONG_BEFORE_IDLE: Duration = Duration::from_secs(5);

    fn relays(coturn: &Coturn) -> TurnRelayConfig {
        let server = |over: &str| {
            TurnServerCredential::new(&coturn.url(over), USER, PASSWORD, None)
                .unwrap()
                .with_priority(0)
        };
        TurnRelayConfig::new(vec![server("udp"), server("tcp")], TurnPolicy::Fallback)
    }

    async fn in_a_call(me: usize, mut conn: PeerConnectSuccess<StackedRatchet>) {
        let cell = conn.channel.p2p_path_cell();
        let first_udp = conn.udp_channel_rx.take().expect("UDP enabled");
        let mut restored = conn.channel.take_restored_udp().expect("restored channels");
        reaches(&cell, P2pPath::Direct, me).await;
        let udp = tokio::time::timeout(MOVE_WITHIN, first_udp)
            .await
            .unwrap()
            .unwrap();
        let (udp_tx, _udp_rx) = udp.split();
        assert_eq!(cell.warm_standby(), None, "peer {me}: no call yet");
        let hold = conn.channel.path_control().hold();
        let (mut tx, mut rx) = conn.channel.split();
        let kept = async {
            while cell.warm_standby() != Some(P2pPath::Turn) {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::time::timeout(MOVE_WITHIN, kept)
            .await
            .unwrap_or_else(|_| panic!("peer {me}: the call got no spare"));
        assert_eq!(cell.get(), P2pPath::Direct, "peer {me}: nothing moved");
        wait_for_peers().await;

        let block = || {
            if me == 0 {
                assert!(kill_udp_socket(udp_tx.local_addr()) > 0);
                assert!(kill_udp_socket(udp_tx.remote_addr()) > 0);
            }
        };
        let mut changes = cell.subscribe();
        let left = async {
            changes
                .wait_for(|s| s.path != P2pPath::Direct)
                .await
                .expect("cell gone")
                .path
        };
        let left = tokio::time::timeout(LONG_BEFORE_IDLE, left);
        let (_, left) = tokio::join!(
            stream_across(&mut tx, &mut rx, &cell, P2pPath::Turn, me, block),
            left
        );
        let left = left.unwrap_or_else(|_| panic!("peer {me}: held to the blocked route"));
        assert_eq!(left, P2pPath::Turn, "peer {me}");
        let _udp = tokio::time::timeout(MOVE_WITHIN, restored.recv())
            .await
            .unwrap_or_else(|_| panic!("peer {me}: the call's UDP never came back"))
            .expect("restored channels closed");
        wait_for_peers().await;
        drop(hold);
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_call_leaves_its_blocked_direct_route_for_the_spare() {
        let coturn = Coturn::start(Duration::from_secs(600));
        run_pair_for(
            server_info::<StackedRatchet>(),
            Some(relays(&coturn)),
            UdpMode::Enabled,
            Arc::new(|me, conn: PeerConnectSuccess<StackedRatchet>| {
                Box::pin(async move { in_a_call(me, conn).await })
            }),
            Arc::new(|_, _| {}),
            |me, builder| node(me, builder, true, PathSwitchConfig::OWNER_DEFAULT),
            [None, None],
        )
        .await;
    }
}
