//! A pair whose only working relay is Cloudflare's carries no VPN traffic; once one of ours comes
//! up, the route is made again on it while a tunnel wants VPN, and VPN traffic flows
//! (docs/plans/vpn/08-relay-and-paths.md §8.3, `citadel_proto::proto::link::p2p::relay_remake`).
//!
//! ```text
//! TURN servers: ours (priority 0, not up yet), Cloudflare's (priority at the line, up)
//!   the pair connects on Cloudflare's relay      → both ends refuse VPN: the relay may not carry it
//!   ours comes up; both tunnels want VPN         → after the remake's first wait, the route moves
//!                                                   onto ours, make-before-break
//!   VPN frames, both ways, on the moved route    → carried
//! ```
//!
//! Needs `turnserver` on PATH, like `turn_relay_p2p`, and is ignored by default:
//! `cargo nextest run -p citadel_sdk --features localhost-testing,vpn --test it
//! -E 'test(/vpn_remakes_its_route_on_our_relay/)' --run-ignored all`.
#![cfg(not(target_family = "wasm"))]

#[cfg(all(test, feature = "localhost-testing", feature = "vpn"))]
mod tests {
    use crate::coturn::{Coturn, CoturnPorts, PASSWORD, USER};
    use crate::relay_pair::moves::{node, quick};
    use crate::relay_pair::pair::*;
    use bytes::BytesMut;
    use citadel_io::tokio;
    use citadel_sdk::prefabs::server::empty::EmptyKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_test_node, wait_for_peers};
    use citadel_sdk::vpn::{get_vpn_packets_healing, Packet, Wants};
    use citadel_types::proto::vpn::VpnPathRefusal;
    use futures::{SinkExt, StreamExt};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// Test bounds, not latency assertions: the remake's first wait (production's, 30 s), a move
    /// (`MOVE_WITHIN`, 40 s) and slack; how long a VPN frame is resent until one arrives.
    const REMADE_WITHIN: Duration = Duration::from_secs(120);
    const FLOWS_WITHIN: Duration = Duration::from_secs(15);
    const RESEND: Duration = Duration::from_millis(100);
    const UDP_WAIT: Duration = Duration::from_secs(10);
    const NOT_OURS: Option<VpnPathRefusal> = Some(VpnPathRefusal::RelayNotOurs {
        path: PathKind::Turn,
    });

    /// Direct disabled, so the pair takes TURN; the admin's switch lets TURN carry VPN.
    fn policy() -> PathPolicy {
        let rules = PathKind::ALL
            .into_iter()
            .map(|kind| PathRule {
                kind,
                enabled: kind != PathKind::Direct,
                attempt_timeout: Duration::from_secs(30),
                cost_weight: 1,
                classes: match kind == PathKind::Turn {
                    true => PathClasses::of(&PathClass::EVERY),
                    false => PathClasses::ALL,
                },
            })
            .collect();
        PathPolicy::new(rules, PathClasses::NONE).unwrap()
    }

    /// Control: stop the remake loop (`relay_remake::carry` returns at once) and the route never
    /// leaves Cloudflare's relay.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "needs turnserver on PATH"]
    async fn vpn_remakes_its_route_on_our_relay() {
        let cloudflare = Coturn::start(Duration::from_secs(600));
        let ours_at = CoturnPorts::free();
        let ours: Arc<Mutex<Option<Coturn>>> = Arc::default();
        let credential = |url: String, priority: u8| {
            TurnServerCredential::new(&url, USER, PASSWORD, None)
                .unwrap()
                .with_priority(priority)
        };
        let servers = vec![
            credential(ours_at.url("udp"), 0),
            credential(
                cloudflare.url("udp"),
                RankedPath::THIRD_PARTY_RELAY_PRIORITY,
            ),
        ];
        let relay = TurnRelayConfig::new(servers, TurnPolicy::RelayOnly);
        let workspace = server_test_node(EmptyKernel::<StackedRatchet>::default(), |b| {
            let _ = b.with_path_policy(policy());
        });
        let up = ours.clone();
        run_pair_built(
            workspace,
            Some(relay),
            UdpMode::Enabled,
            Arc::new(move |me, conn: PeerConnectSuccess<StackedRatchet>| {
                let up = up.clone();
                Box::pin(async move { one_end(me, conn, ours_at, up).await })
            }),
            Arc::new(|_, _| {}),
            |me, builder: &mut DefaultNodeBuilder| node(me, builder, true, quick()),
        )
        .await;
    }

    async fn one_end(
        me: usize,
        mut conn: PeerConnectSuccess<StackedRatchet>,
        ours_at: CoturnPorts,
        ours: Arc<Mutex<Option<Coturn>>>,
    ) {
        let cell = conn.channel.p2p_path_cell();
        assert_eq!(
            cell.ensure_direct().await.unwrap(),
            P2pPath::Turn,
            "peer {me}"
        );
        assert_eq!(
            cell.vpn_refusal(),
            NOT_OURS,
            "peer {me}: on Cloudflare's relay"
        );
        let udp_rx = conn.udp_channel_rx.take().expect("UDP mode is enabled");
        let mut udp = tokio::time::timeout(UDP_WAIT, udp_rx)
            .await
            .expect("no datagram channel")
            .expect("dropped");
        let restored = conn.channel.take_restored_udp().expect("restored channels");
        let (mut source, mut sink) = get_vpn_packets_healing(&mut udp, restored).expect("VPN ends");
        let mut want = sink.want();
        assert_eq!(want.refusal(), NOT_OURS, "peer {me}: the tunnel's want");
        wait_for_peers().await;
        if me == 0 {
            *ours.lock().unwrap() = Some(Coturn::start_on(ours_at, Duration::from_secs(600)));
        }
        tokio::time::timeout(REMADE_WITHIN, want.carried())
            .await
            .unwrap_or_else(|_| panic!("peer {me}: the route never moved onto our relay"));
        assert_eq!(
            (cell.get(), want.refusal()),
            (P2pPath::Turn, None),
            "peer {me}"
        );
        let frame = |from: usize| Packet(BytesMut::from(&format!("vpn from {from}")[..]));
        let heard = async {
            loop {
                let packet = source
                    .next()
                    .await
                    .expect("VPN source ended")
                    .expect("read");
                if packet.0[..] == frame(1 - me).0[..] {
                    return;
                }
            }
        };
        let mut heard = std::pin::pin!(heard);
        let flows = async {
            let mut tick = tokio::time::interval(RESEND);
            loop {
                tokio::select! {
                    _ = &mut heard => return,
                    _ = tick.tick() => {
                        sink.send(frame(me)).await.expect("a VPN frame refused on our relay")
                    }
                }
            }
        };
        tokio::time::timeout(FLOWS_WITHIN, flows)
            .await
            .unwrap_or_else(|_| panic!("peer {me}: no VPN frame arrived on the remade route"));
        // Keep answering until the other end heard too.
        let keep_speaking = async {
            loop {
                tokio::time::sleep(RESEND).await;
                let _ = sink.send(frame(me)).await;
            }
        };
        tokio::select! {
            _ = wait_for_peers() => {}
            _ = keep_speaking => {}
        }
    }
}
