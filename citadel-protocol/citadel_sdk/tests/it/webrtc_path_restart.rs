//! A WebRTC path whose network is gone from under it is found again without being replaced.
#![cfg(all(test, not(target_family = "wasm"), feature = "localhost-testing", unix))]

use crate::relay_pair::pair::*;
use citadel_io::tokio;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use citadel_sdk::test_common::{server_info, wait_for_peers};
use citadel_wire::udp_traversal::webrtc::local_ips;
use futures::{FutureExt, StreamExt};
use std::sync::Arc;
use std::time::Duration;

/// Bounds a hang; nothing here asserts a latency.
const STEP: Duration = Duration::from_secs(60);

/// Kills the socket of every WebRTC path on this device; how many there were.
pub async fn kill_every_path() -> usize {
    let ips = local_ips().await;
    ips.into_iter().map(kill_udp_sockets_at).sum()
}

/// The path stops working under a pair whose server connection does not, as when a device
/// changes its network. Both ends look for each other again on the connection they have: no
/// message goes to the relay, and the datagram channel a call holds is the one it goes on.
#[tokio::test(flavor = "multi_thread")]
async fn a_path_that_goes_silent_is_found_again_under_its_channels() {
    let peer: Peer = Arc::new(|me, mut conn: PeerConnectSuccess<StackedRatchet>| {
        Box::pin(async move {
            let cell = conn.channel.p2p_path_cell();
            assert_eq!(cell.ensure_direct().await.unwrap(), P2pPath::Direct);
            let udp = conn.udp_channel_rx.take().expect("UDP enabled");
            let udp = tokio::time::timeout(STEP, udp).await.unwrap().unwrap();
            let (udp_tx, mut udp_rx) = udp.split();
            let mut changes = conn.channel.path_changes();
            let (mut tx, mut rx) = conn.channel.split();
            wait_for_peers().await;
            if me == 0 {
                assert!(kill_every_path().await >= 2, "each peer listens");
            }
            wait_for_peers().await;

            let talking = async {
                loop {
                    udp_tx.unbounded_send(&data(0)[..]).unwrap();
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            };
            // What was under way when the path went silent is not what follows it.
            while udp_rx.next().now_or_never().is_some() {}
            tokio::select! {
                heard = tokio::time::timeout(STEP, udp_rx.next()) => {
                    assert!(heard.unwrap().is_some(), "peer {me}'s datagram channel ended");
                }
                () = talking => {}
                left = changes.wait_for(|s| s.path == P2pPath::ServerRelay) => {
                    panic!("peer {me} left the path: {:?}", left.map(|s| *s));
                }
            }
            wait_for_peers().await;
            tx.send(end(0)).await.unwrap();
            assert_eq!(receive_in_order(&mut rx, me).await, 0);
            assert_eq!(cell.get(), P2pPath::Direct);
            wait_for_peers().await;
        })
    });
    let configure = |me: usize, builder: &mut DefaultNodeBuilder| {
        let builder = builder.with_link_manager(LinkManagerMode::Legacy);
        let _ = builder.with_direct_transports(match me {
            0 => DirectTransports::WEBRTC,
            _ => DirectTransports::ALL,
        });
    };
    let server = server_info::<StackedRatchet>();
    let quiet = Arc::new(|_, _| {});
    run_pair_built(server, None, UdpMode::Enabled, peer, quiet, configure).await
}
