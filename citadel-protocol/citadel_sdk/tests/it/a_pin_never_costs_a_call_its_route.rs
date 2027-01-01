//! Messaging pinned to the server relay keeps the TURN route the connection has: found live, the
//! pin released it within seconds, so each call began by ending the link and dialling it anew.
//! The route stays, a call opened under the pin sends over the UDP channel the connection came up
//! with, and the pin takes hold once the route is given up as unused.
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing --test it
//! -E 'test(/a_pin_never_costs/)' --run-ignored all`.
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
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::Duration;

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn a_pin_to_the_server_relay_keeps_the_route_a_call_then_uses() {
        let coturn = Coturn::start(Duration::from_secs(600));
        let server = TurnServerCredential::new(&coturn.url("udp"), USER, PASSWORD, None)
            .unwrap()
            .with_priority(0);
        run_pair_built(
            server_info::<StackedRatchet>(),
            Some(TurnRelayConfig::new(vec![server], TurnPolicy::RelayOnly)),
            UdpMode::Enabled,
            Arc::new(|me, conn| Box::pin(async move { one_end(me, conn).await })),
            Arc::new(|_, _| {}),
            |me, builder: &mut DefaultNodeBuilder| node(me, builder, true, quick()),
        )
        .await;
    }

    async fn one_end(me: usize, mut conn: PeerConnectSuccess<StackedRatchet>) {
        let cell = conn.channel.p2p_path_cell();
        assert_eq!(cell.ensure_direct().await.unwrap(), P2pPath::Turn);
        let udp = conn.udp_channel_rx.take().expect("UDP enabled");
        let (udp_tx, mut udp_rx) = udp.await.expect("a UDP channel").split();
        let control = conn.channel.path_control();
        wait_for_peers().await;
        if me == 0 {
            cell.pin_path(TrafficClass::Reliable, Some(RankedPath::ServerRelay));
        }
        stays(&cell, P2pPath::Turn, me).await;
        wait_for_peers().await;

        let call = control.hold();
        let mut crossed = false;
        // A datagram may be lost, or arrive before the peer reads: each end sends until it hears.
        for _ in 0..100 {
            udp_tx
                .unbounded_send(b"media".as_ref())
                .expect("the call's channel is open");
            let got = tokio::time::timeout(Duration::from_millis(100), udp_rx.next()).await;
            crossed |= matches!(got, Ok(Some(_)));
        }
        assert!(crossed, "peer {me}: the call's channel carried nothing");
        assert_eq!(cell.get(), P2pPath::Turn, "peer {me}: opening the call");
        drop(call);
        wait_for_peers().await;

        // Given up as unused, the route goes, and the pin holds the connection where it is.
        if me == 0 {
            assert!(control.release(), "the route was on TURN");
        }
        reaches(&cell, P2pPath::ServerRelay, me).await;
        stays(&cell, P2pPath::ServerRelay, me).await;
        wait_for_peers().await;
    }
}
