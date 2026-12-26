//! A managed pair whose signed key exchange agreed a stage order (protocol 0.12.14) moves its
//! live route sideways between Direct and TURN, both ways, make-before-break: when a class is
//! pinned to the other path, when its path is drained, and when its path stays below the class's
//! floor. An ordered stream each way straddles every move and arrives whole, each message once:
//! the move re-sends what the peer had not acknowledged on the new route. Unpinned, the route
//! stays where the pin left it. A pair whose stages are not signed (as with an end before
//! 0.12.14) agrees no order and keeps today's behaviour: the same pin and floor move nothing.
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_live_route_moves/)' --run-ignored all`.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing"))]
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

    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Trigger {
        /// Pin messaging to TURN, then to Direct, then unpin.
        Pins,
        /// Drain the direct path.
        Drain,
        /// Every measured round trip is below messaging's floor.
        Floor,
    }

    fn config(trigger: Trigger) -> PathSwitchConfig {
        let mut cfg = quick();
        if trigger == Trigger::Floor {
            cfg.floors.reliable.max_rtt = Duration::ZERO;
            // One move: TURN is below the same floor, and a second would come back.
            cfg.min_stay = Duration::from_secs(600);
        }
        cfg
    }

    async fn run(trigger: Trigger, signed: bool) {
        let coturn = Coturn::start(Duration::from_secs(600));
        let configure = move |me: usize, builder: &mut DefaultNodeBuilder| {
            node(me, builder, signed, config(trigger));
        };
        run_pair_built(
            server_info::<StackedRatchet>(),
            Some(relay(&coturn.url("udp"), USER, PASSWORD)),
            UdpMode::Enabled,
            Arc::new(move |me, conn: PeerConnectSuccess<StackedRatchet>| {
                Box::pin(async move { one_end(trigger, signed, me, conn).await })
            }),
            Arc::new(|_, _| {}),
            configure,
        )
        .await;
    }

    async fn one_end(
        trigger: Trigger,
        signed: bool,
        me: usize,
        conn: PeerConnectSuccess<StackedRatchet>,
    ) {
        let cell = conn.channel.p2p_path_cell();
        assert_eq!(cell.ensure_direct().await.unwrap(), P2pPath::Direct);
        assert_eq!(cell.stage_orders().is_some(), signed, "peer {me}");
        let (mut tx, mut rx) = conn.channel.split();
        wait_for_peers().await;
        if !signed {
            if me == 0 {
                cell.pin_path(TrafficClass::Reliable, Some(TURN));
            }
            stays(&cell, P2pPath::Direct, me).await;
            wait_for_peers().await;
            return;
        }
        let trigger_turn = || match (trigger, me) {
            (Trigger::Pins, 0) => cell.pin_path(TrafficClass::Reliable, Some(TURN)),
            (Trigger::Drain, 1) => cell.drain(DrainReason::PolicyChange),
            _ => {}
        };
        stream_across(&mut tx, &mut rx, &cell, P2pPath::Turn, me, trigger_turn).await;
        reaches(&cell, P2pPath::Turn, me).await;
        wait_for_peers().await;
        if me == 0 && trigger == Trigger::Pins {
            cell.pin_path(TrafficClass::Reliable, None);
        }
        // Nothing asks it back: TURN works, and upgrades are not opportunistic.
        if trigger != Trigger::Floor {
            stays(&cell, P2pPath::Turn, me).await;
        }
        wait_for_peers().await;
        if trigger != Trigger::Pins {
            return;
        }
        let pin_direct = || {
            if me == 1 {
                cell.pin_path(TrafficClass::Reliable, Some(RankedPath::Direct));
            }
        };
        stream_across(&mut tx, &mut rx, &cell, P2pPath::Direct, me, pin_direct).await;
        reaches(&cell, P2pPath::Direct, me).await;
        wait_for_peers().await;
        if me == 1 {
            cell.pin_path(TrafficClass::Reliable, None);
        }
        stays(&cell, P2pPath::Direct, me).await;
        wait_for_peers().await;
    }

    /// The pins move the route Direct to TURN and back, without losing a message; unpinned, it
    /// stays each time.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn pins_move_the_route_both_ways_and_unpinning_stays() {
        run(Trigger::Pins, true).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_drained_direct_path_is_left_for_turn_and_turn_is_kept() {
        run(Trigger::Drain, true).await;
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_direct_path_below_its_floor_is_left_for_turn() {
        run(Trigger::Floor, true).await;
    }

    /// The control for all three: an unsigned pair agrees no order, and neither the pin nor the
    /// floor (both in force here) moves its route.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_pair_without_an_agreed_order_moves_nothing() {
        run(Trigger::Floor, false).await;
    }
}
