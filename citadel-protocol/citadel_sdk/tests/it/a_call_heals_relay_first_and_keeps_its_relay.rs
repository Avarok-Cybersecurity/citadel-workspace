//! Media's stage order (protocol 0.12.14) is the order both ends rank its paths in. The owner's
//! is direct first since 0.15.31 (`1dbdf345f`; relay-first before): a pair carrying a call whose
//! direct path fails goes on over TURN at once and is back on Direct after `min_stay`. Where both
//! ends ask for relay-first, it stays on TURN though Direct works again: a working relay is not left unless a path fails, drains, falls
//! below its floor or is pinned (`opportunistic_upgrade` is off). The same loss with no call
//! heals onto Direct, as messaging always has (the control).
//!
//! Pinned back to Direct during the call, the route moves make-before-break, the call's UDP
//! channel follows it, and the TURN allocation is kept, carrying nothing, until the call ends
//! (`relay_keepalive_until_call_end`); with that setting off it is given back at once (the
//! control).
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_call_heals_relay_first/)' --run-ignored all`.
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

    /// Long enough for the warm relay's check (2 s) and the release (`TURN_RELEASE_TIMEOUT`).
    const RELEASED_WITHIN: Duration = Duration::from_secs(10);

    #[derive(Clone, Copy, Debug, PartialEq)]
    struct Case {
        /// Whether a call holds the route when its direct path fails.
        call: bool,
        /// Whether both ends rank a relay before Direct for media; else the owner's ranking.
        relay_first: bool,
        /// `PathSwitchConfig::relay_keepalive_until_call_end`.
        keep_warm: bool,
    }

    async fn run(case: Case) {
        let coturn = Coturn::start(Duration::from_secs(600));
        let configure = move |me: usize, builder: &mut DefaultNodeBuilder| {
            let cfg = PathSwitchConfig {
                relay_keepalive_until_call_end: case.keep_warm,
                ..quick()
            };
            match case.relay_first {
                true => relay_first_node(me, builder, true, cfg),
                false => node(me, builder, true, cfg),
            }
        };
        run_pair_built(
            server_info::<StackedRatchet>(),
            Some(relay(&coturn.url("udp"), USER, PASSWORD)),
            UdpMode::Enabled,
            Arc::new(move |me, conn: PeerConnectSuccess<StackedRatchet>| {
                Box::pin(async move { one_end(case, me, conn).await })
            }),
            Arc::new(|_, _| {}),
            configure,
        )
        .await;
    }

    /// Sends as a call does, until its channel ends.
    async fn talk(udp_tx: OutboundUdpSender) {
        while udp_tx.unbounded_send(&b"sound"[..]).is_ok() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    async fn one_end(case: Case, me: usize, mut conn: PeerConnectSuccess<StackedRatchet>) {
        let cell = conn.channel.p2p_path_cell();
        assert_eq!(cell.ensure_direct().await.unwrap(), P2pPath::Direct);
        let udp = conn.udp_channel_rx.take().expect("UDP enabled");
        let udp = udp.await.expect("a UDP channel");
        let mut restored = conn.channel.take_restored_udp().expect("restored channels");
        let control = conn.channel.path_control();
        let hold = case.call.then(|| control.hold());
        let (mut tx, mut rx) = conn.channel.split();
        let (udp_tx, _udp_rx) = udp.split();
        let ends = (udp_tx.local_addr(), udp_tx.remote_addr());
        if case.call {
            tokio::spawn(talk(udp_tx));
        }
        wait_for_peers().await;
        if me == 0 {
            // Both ends of the direct path live in this process.
            assert!(kill_udp_socket(ends.0) > 0);
            assert!(kill_udp_socket(ends.1) > 0);
        }
        let healed = match case.call && case.relay_first {
            true => P2pPath::Turn,
            false => P2pPath::Direct,
        };
        // A call leaves its dead route for a relayed one before the route's idle limit cuts it.
        let lost_onto = match case.call {
            true => P2pPath::Turn,
            false => P2pPath::ServerRelay,
        };
        let mut changes = cell.subscribe();
        tokio::time::timeout(MOVE_WITHIN, changes.wait_for(|s| s.path == lost_onto))
            .await
            .unwrap_or_else(|_| panic!("peer {me}: the lost direct route was never noticed"))
            .expect("cell gone");
        reaches(&cell, healed, me).await;
        stays(&cell, healed, me).await;
        wait_for_peers().await;
        let Some(hold) = hold.filter(|_| case.relay_first) else {
            return;
        };
        // Channels restored by the heal, before the move, are not the move's.
        while restored.try_recv().is_ok() {}
        let pin_direct = || {
            if me == 1 {
                cell.pin_path(TrafficClass::Unreliable, Some(RankedPath::Direct));
            }
        };
        stream_across(&mut tx, &mut rx, &cell, P2pPath::Direct, me, pin_direct).await;
        reaches(&cell, P2pPath::Direct, me).await;
        tokio::time::timeout(MOVE_WITHIN, restored.recv())
            .await
            .unwrap_or_else(|_| panic!("peer {me}: the call's UDP never followed the move"))
            .expect("restored channels closed");
        wait_for_peers().await;
        let released_now = all_turn_allocations_released(TURN_RELEASE_TIMEOUT * 2).await;
        assert_eq!(
            released_now, !case.keep_warm,
            "peer {me}: the relay after the move"
        );
        wait_for_peers().await;
        drop(hold);
        assert!(
            all_turn_allocations_released(RELEASED_WITHIN).await,
            "peer {me}: the warm relay outlived the call"
        );
        assert_eq!(cell.get(), P2pPath::Direct, "peer {me}");
        wait_for_peers().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_call_heals_relay_first_stays_and_keeps_its_relay_warm_after_moving_back() {
        run(Case {
            call: true,
            relay_first: true,
            keep_warm: true,
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn without_keep_warm_the_relay_is_given_back_at_the_move() {
        run(Case {
            call: true,
            relay_first: true,
            keep_warm: false,
        })
        .await;
    }

    /// The owner's ranking: a call whose direct path fails is soon back on a direct path.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn by_the_owners_ranking_a_call_goes_back_to_direct() {
        run(Case {
            call: true,
            relay_first: false,
            keep_warm: true,
        })
        .await;
    }

    /// The control: the same loss without a call heals Direct first, whatever media's order.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn without_a_call_the_same_loss_heals_onto_direct() {
        run(Case {
            call: false,
            relay_first: true,
            keep_warm: true,
        })
        .await;
    }
}
