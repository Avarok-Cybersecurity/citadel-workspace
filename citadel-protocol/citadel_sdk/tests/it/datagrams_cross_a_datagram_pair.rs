#![cfg(not(target_family = "wasm"))]
//! Two SDK peers whose connection runs over the server relay (no direct path, no TURN) agree on a
//! datagram pair in band, take their seats on the SDK's own pair relay, and their unreliable
//! channel crosses it. A refused opening seat leaves the connection carrying its messages and no
//! pair; a renewal opens a new session in the same seat, which replaces the old and still carries.
//!
//! The seats stand in for what the workspace server grants (`PairIo`); the relay is a real
//! WebTransport endpoint keeping the edge's contract (`misc::pair_test_relay`). The end-to-end
//! test against the real edge is `datagram_pair_edge`.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::relay_pair::pair::*;
    use citadel_io::tokio;
    use citadel_sdk::citadel_negotiation::{CapabilityBits, Hello, SettingId};
    use citadel_sdk::datagram_pair::{take, PairGrant, PairIo};
    use citadel_sdk::prelude::*;
    use citadel_sdk::remote_ext::results::PeerConnectSuccess;
    use citadel_sdk::test_common::wait_for_peers;
    use futures::future::BoxFuture;
    use futures::StreamExt;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    const TIMINGS: WebTransportTimings = WebTransportTimings {
        keep_alive: Duration::from_secs(1),
        max_idle: Duration::from_secs(10),
    };
    /// Test bound: a channel that never arrives fails the test instead of hanging it.
    const PATIENCE: Duration = Duration::from_secs(30);

    /// What the workspace server would grant: a seat on the test relay for this pair and side.
    struct Seats {
        relay: Arc<TestRelay>,
        side: u8,
        refuse_opening: bool,
        /// Seconds from now the token expires, and must be renewed by.
        life: (u64, u64),
        asked: Mutex<Vec<Option<String>>>,
    }

    impl PairIo for Seats {
        fn seat(
            &self,
            _: u64,
            nonce: String,
            relay: Option<String>,
        ) -> BoxFuture<'static, Option<PairGrant>> {
            self.asked.lock().unwrap().push(relay.clone());
            let refused = self.refuse_opening && relay.is_none();
            let url = self.relay.url(&nonce[..12], self.side);
            let trust = self.relay.trust.clone();
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_secs();
            let life = self.life;
            Box::pin(async move {
                (!refused).then(|| PairGrant {
                    relay_id: "turn1".into(),
                    seat: PairSeat::new(&url, trust, TIMINGS).unwrap(),
                    expires_at: now + life.0,
                    renew_by: now + life.1,
                })
            })
        }

        fn server_policy(&self) -> Option<PathPolicy> {
            None
        }
    }

    fn hello() -> Hello {
        let pair = (SettingId::DATAGRAM_PAIR, CapabilityBits::IN_BAND);
        Hello::new(*citadel_proto::constants::PROTOCOL_VERSION, vec![pair])
    }

    fn client() -> NativeClientConfig {
        NativeClientConfig::new(Arc::new(
            citadel_wire::quic::insecure::rustls_client_config(),
        ))
    }

    /// How each case runs: whether the opener is refused, and the seats' life.
    #[derive(Clone, Copy)]
    struct Case {
        refuse_opening: bool,
        life: (u64, u64),
        /// How many channels each end must see cross (a renewal hands over a new one).
        channels: usize,
    }

    async fn run(case: Case) -> Vec<Vec<Option<String>>> {
        let relay = Arc::new(TestRelay::start(EDGE_RULES));
        let asked = Arc::new(Mutex::new(Vec::new()));
        let record = asked.clone();
        let peer: Peer = Arc::new(move |me, mut conn: PeerConnectSuccess<StackedRatchet>| {
            let relay = relay.clone();
            let record = record.clone();
            Box::pin(async move {
                assert_eq!(
                    conn.channel.p2p_path_cell().status().path,
                    P2pPath::ServerRelay
                );
                let (local, peer) = (conn.channel.get_session_cid(), conn.channel.get_peer_cid());
                let lane = conn.channel.open_negotiation(hello()).unwrap();
                let mut restored = conn.channel.take_restored_udp().expect("restored channels");
                let seats = Arc::new(Seats {
                    relay,
                    side: u8::from(local > peer),
                    refuse_opening: case.refuse_opening,
                    life: case.life,
                    asked: Mutex::new(Vec::new()),
                });
                let node = conn.remote.remote().clone();
                let handle = take(lane, node, (local, peer), seats.clone(), client()).unwrap();
                let (mut tx, mut rx) = conn.channel.split();
                wait_for_peers().await;
                // The Loser asks (Wanted), so the Leader's answer is what opens the pair.
                if local > peer {
                    handle.want();
                }
                if case.refuse_opening {
                    let none = tokio::time::timeout(Duration::from_secs(5), restored.recv()).await;
                    assert!(none.is_err(), "peer {me}: no seat, no pair channel");
                } else {
                    for n in 0..case.channels {
                        let channel = tokio::time::timeout(PATIENCE, restored.recv()).await;
                        let channel = channel.expect("a pair channel arrives").unwrap();
                        crosses(channel, me, n).await;
                    }
                }
                // The connection still carries its messages, pair or none.
                tx.send(data(0)).await.unwrap();
                tx.send(end(1)).await.unwrap();
                assert_eq!(receive_in_order(&mut rx, me).await, 1);
                record
                    .lock()
                    .unwrap()
                    .push(seats.asked.lock().unwrap().clone());
                wait_for_peers().await;
                drop(handle);
            })
        });
        let none: PathObserver = Arc::new(|_, _| {});
        let server = citadel_sdk::test_common::server_info::<StackedRatchet>();
        run_pair_on(
            server,
            Some(black_hole_relay()),
            UdpMode::Disabled,
            peer,
            none,
        )
        .await;
        let asked = asked.lock().unwrap().clone();
        asked
    }

    /// Sends datagrams until one of the peer's arrives, and keeps answering until the peer has
    /// one of ours too (the barrier).
    async fn crosses(channel: UdpChannel<StackedRatchet>, me: usize, n: usize) {
        let (tx, mut rx) = channel.split();
        assert_eq!(
            tx.carrier().0,
            DatagramCarrier::OurRelay,
            "peer {me}: on our relay"
        );
        let heard = async {
            loop {
                let _ = tx.unbounded_send(&[me as u8; 900][..]);
                if let Ok(Some(got)) =
                    tokio::time::timeout(Duration::from_millis(100), rx.next()).await
                {
                    assert_eq!(got.len(), 900);
                    return;
                }
            }
        };
        tokio::time::timeout(PATIENCE, heard)
            .await
            .unwrap_or_else(|_| panic!("peer {me}: channel {n} never crossed"));
        let keep_sending = async {
            loop {
                let _ = tx.unbounded_send(&[me as u8; 900][..]);
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        };
        tokio::select! { _ = wait_for_peers() => {}, _ = keep_sending => {} }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn the_unreliable_channel_crosses_a_datagram_pair() {
        let asked = run(Case {
            refuse_opening: false,
            life: (600, 480),
            channels: 1,
        })
        .await;
        let openings: usize = asked.iter().flatten().filter(|r| r.is_none()).count();
        assert_eq!(
            openings, 1,
            "one opening seat between the two ends: {asked:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_refused_seat_leaves_the_connection_and_no_pair() {
        let asked = run(Case {
            refuse_opening: true,
            life: (600, 480),
            channels: 0,
        })
        .await;
        let joins: usize = asked.iter().flatten().filter(|r| r.is_some()).count();
        assert_eq!(
            joins, 0,
            "no end joined a pair that was never agreed: {asked:?}"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 8)]
    async fn a_renewal_replaces_the_session_in_the_same_seat_and_still_carries() {
        // Renewed at 80% of a 6 s token: about 5 s in.
        let asked = run(Case {
            refuse_opening: false,
            life: (6, 6),
            channels: 2,
        })
        .await;
        let renewals: usize = asked.iter().flatten().filter(|r| r.is_some()).count();
        assert!(
            renewals >= 3,
            "the Loser joined, then each end asked again with the relay named: {asked:?}"
        );
    }
}
