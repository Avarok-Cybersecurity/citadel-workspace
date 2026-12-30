//! Warm standby promotion (topology P3c). A call made relay-first (both ends ask for that order;
//! the owner's is direct first since `1dbdf345f`) moves to Direct, and its TURN
//! route is kept warm, carrying nothing (`relay_keepalive_until_call_end`). When Direct then dies
//! mid-call, the warm TURN route takes its place at once: the path goes Direct to TURN without
//! touching the server relay, the call's UDP channel follows it, and an ordered stream across the
//! loss arrives whole, each message once. The control, with keep-warm off, has no standby: the
//! call leaves the silent route too, but for a TURN route that has to be opened first.
//!
//! The addresses of the call's UDP channel say which: the standby's are those the call had on TURN
//! before it moved to Direct. Each end also reports the gap from its route leaving Direct to the
//! call's new UDP channel; noticing the loss is the same in both cases and is not in it.
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_lost_route_is_replaced/)' --run-ignored all --no-capture`.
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
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    /// The gap of a route swap: the route is swapped and a datagram channel started in one step
    /// (well under a millisecond here).
    const SWAPPED_WITHIN: Duration = Duration::from_millis(25);

    async fn run(keep_warm: bool) {
        let coturn = Coturn::start(Duration::from_secs(600));
        let configure = move |me: usize, builder: &mut DefaultNodeBuilder| {
            let cfg = PathSwitchConfig {
                relay_keepalive_until_call_end: keep_warm,
                ..quick()
            };
            relay_first_node(me, builder, true, cfg);
        };
        run_pair_for(
            server_info::<StackedRatchet>(),
            Some(relay(&coturn.url("udp"), USER, PASSWORD)),
            UdpMode::Enabled,
            Arc::new(move |me, conn: PeerConnectSuccess<StackedRatchet>| {
                Box::pin(async move { one_end(keep_warm, me, conn).await })
            }),
            Arc::new(|_, _| {}),
            configure,
            [Some(TrafficClass::Unreliable), None],
        )
        .await;
    }

    async fn one_end(keep_warm: bool, me: usize, mut conn: PeerConnectSuccess<StackedRatchet>) {
        let cell = conn.channel.p2p_path_cell();
        let first_udp = conn.udp_channel_rx.take().expect("UDP enabled");
        let mut restored = conn.channel.take_restored_udp().expect("restored channels");
        let hold = conn.channel.path_control().hold();
        let (mut tx, mut rx) = conn.channel.split();
        // Made for a call, in a workspace that is relay-first: so from the first attempt.
        reaches(&cell, P2pPath::Turn, me).await;
        let first_udp = tokio::time::timeout(MOVE_WITHIN, first_udp)
            .await
            .unwrap_or_else(|_| panic!("peer {me}: no UDP on the first TURN route"))
            .expect("UDP enabled");
        let (first_tx, _first_rx) = first_udp.split();
        let kept = (first_tx.local_addr(), first_tx.remote_addr());
        wait_for_peers().await;
        let pin_direct = || {
            if me == 1 {
                cell.pin_path(TrafficClass::Unreliable, Some(RankedPath::Direct));
            }
        };
        stream_across(&mut tx, &mut rx, &cell, P2pPath::Direct, me, pin_direct).await;
        let direct_udp = tokio::time::timeout(MOVE_WITHIN, restored.recv())
            .await
            .unwrap_or_else(|_| panic!("peer {me}: the call never followed the move to Direct"))
            .expect("restored channels closed");
        wait_for_peers().await;
        if me == 1 {
            cell.pin_path(TrafficClass::Unreliable, None);
        }
        let standby = keep_warm.then_some(P2pPath::Turn);
        assert_eq!(cell.warm_standby(), standby, "peer {me}: the standby");
        while restored.try_recv().is_ok() {}
        let (direct_tx, _direct_rx) = direct_udp.split();
        wait_for_peers().await;
        let killed_at = Instant::now();
        let kill = || {
            if me == 0 {
                // Both ends of the direct path live in this process.
                assert!(kill_udp_socket(direct_tx.local_addr()) > 0);
                assert!(kill_udp_socket(direct_tx.remote_addr()) > 0);
            }
        };
        let follow = async {
            let mut changes = cell.subscribe();
            let left =
                tokio::time::timeout(MOVE_WITHIN, changes.wait_for(|s| s.path != P2pPath::Direct))
                    .await
                    .unwrap_or_else(|_| {
                        panic!("peer {me}: the lost direct route was never noticed")
                    })
                    .expect("cell gone")
                    .path;
            let left_at = Instant::now();
            let udp = tokio::time::timeout(MOVE_WITHIN, restored.recv())
                .await
                .unwrap_or_else(|_| panic!("peer {me}: the call's UDP never came back"))
                .expect("restored channels closed");
            (left, left_at, Instant::now(), udp)
        };
        let (_, (left, left_at, udp_at, udp)) = tokio::join!(
            stream_across(&mut tx, &mut rx, &cell, P2pPath::Turn, me, kill),
            follow
        );
        let gap = udp_at - left_at;
        eprintln!(
            "[warm-standby] peer {me} keep_warm={keep_warm}: left Direct for {left:?} {:?} after the cut; call channel back {gap:?} later",
            left_at - killed_at
        );
        assert_eq!(left, P2pPath::Turn, "peer {me}: straight to TURN");
        assert!(gap < SWAPPED_WITHIN, "peer {me}: the swap took {gap:?}");
        let (udp_tx, udp_rx) = udp.split();
        assert_eq!(
            (udp_tx.local_addr(), udp_tx.remote_addr()) == kept,
            keep_warm,
            "peer {me}: on the kept route exactly where one was kept"
        );
        assert_eq!(cell.get(), P2pPath::Turn, "peer {me}");
        wait_for_peers().await;
        datagram_crosses(me, udp_tx, udp_rx).await;
        wait_for_peers().await;
        drop(hold);
    }

    /// The call's new channel carries datagrams: peer 0 sends until peer 1 has one.
    async fn datagram_crosses(
        me: usize,
        udp_tx: OutboundUdpSender,
        mut udp_rx: PeerChannelRecvHalf<StackedRatchet>,
    ) {
        match me {
            0 => {
                for _ in 0..40 {
                    udp_tx.unbounded_send(&b"after the loss"[..]).unwrap();
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
            _ => {
                let got = tokio::time::timeout(Duration::from_secs(10), udp_rx.next())
                    .await
                    .expect("no datagram on the call's new channel")
                    .expect("the channel ended");
                assert_eq!(got.as_ref(), b"after the loss");
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_lost_direct_route_is_replaced_by_the_warm_turn_route_at_once() {
        run(true).await;
    }

    /// The control: without a warm standby the same loss waits for a TURN route to be opened.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn without_a_warm_standby_the_loss_waits_for_a_new_route() {
        run(false).await;
    }
}
