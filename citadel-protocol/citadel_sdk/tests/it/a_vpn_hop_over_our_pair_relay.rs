#![cfg(not(target_family = "wasm"))]
//! A VPN hop over our relay (docs/plans/vpn/08-relay-and-paths.md §8.3, decision 8). Two peers
//! whose connection runs over the server relay carry their datagrams on a datagram pair, seated
//! on a real WebTransport pair relay. VPN rides it only while the server's policy lets the Turn
//! path carry the `Vpn` class, the admin's switch:
//!
//! ```text
//! Turn carries Vpn → client --VPN--> pair relay --> exit, the echo returns
//! Turn closed      → both ends' budget is RelayNotAllowed{Turn}; a send is refused
//! closed mid-flow  → the next seat's channel takes over, its budget flips, and the client's
//!                    tunnel ends PathRefused (the agent's RelayRuleClosed)
//! ```
//!
//! The refusal is the sender's: the pair relay is our own and has no VPN gate (a stated limit).
//! The server relay carries no P2P datagram in this release (a relayed connection's datagrams
//! ride the pair); the server's proxy drops and counts every VPN-tagged packet it does see,
//! proved by `citadel_proto`'s
//! `vpn_relay_tests::every_vpn_tagged_packet_is_dropped_and_counted_on_both_ports_whatever_the_switch`.

#[cfg(all(test, feature = "localhost-testing", feature = "vpn"))]
mod tests {
    use crate::relay_pair::pair::*;
    use crate::relay_pair::seat_open::{open_pair, Case, OpenPair, PolicySource, SeatSource};
    use bytes::BytesMut;
    use citadel_io::tokio;
    use citadel_sdk::datagram_pair::PairHandle;
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::{server_info, wait_for_peers};
    use citadel_sdk::types::proto::vpn::VpnPathRefusal;
    use citadel_sdk::vpn::citadel_vpn::{Ask, RecordsChoice, Want, Wish};
    use citadel_sdk::vpn::{
        get_vpn_packets_healing, open, Budget, Ended, HealingEnds, Packet, Wishes,
    };
    use futures::{SinkExt, StreamExt};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    /// Test bounds: how long a channel, an echo or a flipped budget is awaited, resending each
    /// `RESEND`.
    const PATIENCE: Duration = Duration::from_secs(30);
    const RESEND: Duration = Duration::from_millis(100);
    const CLIENT: usize = 0;
    const CLOSED: VpnPathRefusal = VpnPathRefusal::RelayNotAllowed {
        path: PathKind::Turn,
    };

    /// Every path open to every class; the admin's switch decides whether the relays carry VPN.
    fn policy(through_relays: bool) -> PolicySource {
        let rules = PathKind::ALL
            .into_iter()
            .map(|kind| PathRule {
                kind,
                enabled: true,
                attempt_timeout: Duration::from_secs(30),
                cost_weight: 1,
                classes: PathClasses::ALL,
            })
            .collect();
        let base = PathPolicy::new(rules, PathClasses::NONE).unwrap();
        Arc::new(Mutex::new(Some(
            base.with_vpn_classes(through_relays, true),
        )))
    }

    fn on_test_relay() -> SeatSource {
        let relay = Arc::new(TestRelay::start(EDGE_RULES));
        Arc::new(move |nonce, side| (relay.url(&nonce[..12], side), relay.trust.clone()))
    }

    /// One peer's VPN ends on its pair, following each channel a renewal hands over, with what
    /// must stay alive while they are used.
    async fn vpn_ends(
        conn: &mut PeerConnectSuccess<StackedRatchet>,
        seats: SeatSource,
        policy: PolicySource,
        life: (u64, u64),
    ) -> (
        HealingEnds<StackedRatchet>,
        (PairHandle, UdpChannel<StackedRatchet>),
    ) {
        let case = Case {
            refuse_opening: false,
            life,
            channels: 1,
        };
        let OpenPair {
            handle,
            mut restored,
            loser,
            ..
        } = open_pair(conn, seats, case, policy);
        wait_for_peers().await;
        if loser {
            handle.want();
        }
        let first = tokio::time::timeout(PATIENCE, restored.recv()).await;
        let mut first = first.expect("a pair channel arrives").unwrap();
        let ends = get_vpn_packets_healing(&mut first, restored).expect("VPN ends");
        (ends, (handle, first))
    }

    /// Two peers over the server relay, each given its VPN ends on a pair under `policy`; the task
    /// `body` may leave running (the exit's echo) runs until both are done.
    async fn pair<F, Fut>(policy: PolicySource, life: (u64, u64), body: F)
    where
        F: Fn(usize, HealingEnds<StackedRatchet>) -> Fut + Send + Sync + 'static,
        Fut: std::future::Future<Output = Option<tokio::task::JoinHandle<()>>> + Send + 'static,
    {
        let seats = on_test_relay();
        let body = Arc::new(body);
        let peer: Peer = Arc::new(move |me, mut conn: PeerConnectSuccess<StackedRatchet>| {
            let (seats, policy, body) = (seats.clone(), policy.clone(), body.clone());
            Box::pin(async move {
                let (ends, held) = vpn_ends(&mut conn, seats, policy, life).await;
                let running = body(me, ends).await;
                wait_for_peers().await;
                if let Some(running) = running {
                    running.abort();
                }
                drop(held);
            })
        });
        let none: PathObserver = Arc::new(|_, _| {});
        let server = server_info::<StackedRatchet>();
        run_pair_on(
            server,
            Some(black_hole_relay()),
            UdpMode::Disabled,
            peer,
            none,
        )
        .await;
    }

    /// Sends `text` until its echo arrives, or [`PATIENCE`] passes.
    async fn echoes(ends: &mut HealingEnds<StackedRatchet>, text: &[u8]) -> bool {
        let deadline = tokio::time::Instant::now() + PATIENCE;
        while tokio::time::Instant::now() < deadline {
            let _ = ends.1.send(Packet(BytesMut::from(text))).await;
            if let Ok(Some(Ok(echo))) = tokio::time::timeout(RESEND, ends.0.next()).await {
                if &echo.0[..] == text {
                    return true;
                }
            }
        }
        false
    }

    /// The exit: echoes every VPN frame until the pair ends.
    fn echo(mut ends: HealingEnds<StackedRatchet>) -> tokio::task::JoinHandle<()> {
        tokio::spawn(async move {
            while let Some(Ok(frame)) = ends.0.next().await {
                let _ = ends.1.send(frame).await;
            }
        })
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_vpn_hop_crosses_our_relay_while_the_turn_path_carries_vpn() {
        pair(policy(true), (600, 480), |me, mut ends| async move {
            assert!(ends.1.budget().is_ok(), "peer {me}");
            if me != CLIENT {
                return Some(echo(ends));
            }
            assert!(echoes(&mut ends, b"over our relay").await, "no VPN echo");
            None
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_closed_turn_path_refuses_vpn_at_the_sender() {
        pair(policy(false), (600, 480), |me, mut ends| async move {
            assert_eq!(ends.1.budget(), Err(CLOSED), "peer {me}");
            let sent = ends.1.send(Packet(BytesMut::from(&b"anyway"[..]))).await;
            assert!(sent.is_err(), "peer {me}: a refused path took a VPN frame");
            None
        })
        .await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn closing_the_turn_path_mid_flow_ends_the_tunnel_as_refused() {
        let switch = policy(true);
        let flip = switch.clone();
        // Renewed at 80% of a 6 s token: the next seat comes about 5 s in.
        pair(switch, (6, 6), move |me, mut ends| {
            let flip = flip.clone();
            async move {
                if me != CLIENT {
                    return Some(echo(ends));
                }
                assert!(echoes(&mut ends, b"before").await, "no VPN echo before");
                *flip.lock().unwrap() = policy(false).lock().unwrap().take();
                let deadline = tokio::time::Instant::now() + PATIENCE;
                while ends.1.budget().is_ok() && tokio::time::Instant::now() < deadline {
                    // The source swaps in the renewal's ends as it is read.
                    let _ = tokio::time::timeout(RESEND, ends.0.next()).await;
                }
                assert_eq!(ends.1.budget(), Err(CLOSED), "the budget never flipped");
                let ask = Ask {
                    want: Want::Everything,
                    records: RecordsChoice::ServerSetting,
                    round: 0,
                };
                let wishes = Wishes::always(Wish { ask, agreed: None });
                match open(&mut ends, wishes).await {
                    Err(Ended::PathRefused(refusal)) => assert_eq!(refusal, CLOSED),
                    other => panic!("the tunnel did not end as refused: {other:?}"),
                }
                None
            }
        })
        .await;
    }
}
