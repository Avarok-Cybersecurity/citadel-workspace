//! The datagram pair cases' shared run: two SDK peers on the server relay agree on a pair in band
//! and take their seats wherever a `SeatSource` puts them (the SDK's test relay, or a real edge).
//! The seats stand in for what the workspace server grants (`PairIo`).

use super::seat_open::{open_pair, OpenPair};
pub use super::seat_open::{Case, SeatSource};
use crate::relay_pair::pair::*;
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use citadel_sdk::test_common::wait_for_peers;
use futures::StreamExt;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Test bound: a channel that never arrives fails the test instead of hanging it.
const PATIENCE: Duration = Duration::from_secs(30);

/// Two peers on the server relay take their pair's seats from `source`; what each end asked
/// for, by relay (`None`: an opening seat).
pub async fn run(case: Case, source: SeatSource) -> Vec<Vec<Option<String>>> {
    let asked = Arc::new(Mutex::new(Vec::new()));
    let record = asked.clone();
    let peer: Peer = Arc::new(move |me, mut conn: PeerConnectSuccess<StackedRatchet>| {
        let source = source.clone();
        let record = record.clone();
        Box::pin(async move {
            let OpenPair {
                handle,
                mut restored,
                seats,
                loser,
            } = open_pair(&mut conn, source, case, Arc::new(Mutex::new(None)));
            let (mut tx, mut rx) = conn.channel.split();
            wait_for_peers().await;
            if loser {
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
            if let Ok(Some(got)) = tokio::time::timeout(Duration::from_millis(100), rx.next()).await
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
