//! WASM P2P integration test — two WASM clients connect through a native server, P2P-connect over
//! a WebRTC DataChannel pair, then exercise the UDP subsystem (unordered DataChannel) end-to-end:
//! a raw datagram echo plus a `citadel_sdk::media` stream.
//!
//! Requires a running `wasm_test_server` on `ws://127.0.0.1:25522`, which also answers the
//! STUN servers the clients' ICE agents are given (`BROWSER_STUN_SERVERS`).
//! Run via: `cargo make test-wasm-p2p-docker` (Docker) or manually start the server.
//!
//! Uses `wasm-pack test --headless --chrome` to execute in a real browser
//! environment with native WebSocket support. Both clients run concurrently
//! in a single-threaded WASM runtime via `futures::join!`.
#![cfg(target_family = "wasm")]

use citadel_sdk::media::{MediaEndpoint, MediaTransportKind};
use citadel_sdk::prefabs::client::peer_connection::PeerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use uuid::Uuid;
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

#[path = "wasm_common/media.rs"]
mod media;
use media::{index_of, media_config, pcm_frame, receive_pcm, send_pcm, MEDIA_FRAMES};

const WS_SERVER: &str = "127.0.0.1:25522";

/// Two WASM clients connect to the native server, then P2P connect through it. With UDP enabled,
/// each side must also receive a real `UdpChannel` over the unordered DataChannel; A echoes what
/// B sends, then B streams synthetic PCM frames to A via `citadel_sdk::media`.
#[wasm_bindgen_test]
async fn test_wasm_p2p_connect() {
    // Surface the panic text in the harness (wasm-bindgen-test captures console.error);
    // citadel_logging's default hook exits before the message reaches the console.
    std::panic::set_hook(Box::new(|info| {
        web_sys::console::error_1(&format!("TEST PANIC: {info}").into());
    }));
    citadel_logging::setup_log_no_panic_hook();

    let uuid_a = Uuid::new_v4();
    let uuid_b = Uuid::new_v4();

    // Client A: connect to server, then P2P to B
    let agg_a = PeerConnectionSetupAggregator::default()
        .with_peer_custom(uuid_b)
        .with_udp_mode(UdpMode::Enabled)
        .ensure_registered()
        .add();

    let settings_a = DefaultServerConnectionSettingsBuilder::transient_with_id(
        WS_SERVER,
        uuid_a,
        CertVerification::SelfSignedAccepted,
    )
    .with_udp_mode(UdpMode::Disabled)
    .build()
    .expect("build settings A");

    let kernel_a =
        PeerConnectionKernel::new(settings_a, agg_a, |mut connections, remote| async move {
            web_sys::console::log_1(&"A: connected".into());
            let mut conn = connections.recv().await.unwrap()?;
            log::info!(
                "Client A: P2P connected to peer cid={}",
                conn.channel.get_peer_cid()
            );
            web_sys::console::log_1(&"A: p2p connected, awaiting the direct path".into());
            // The channel arrives over the server relay; the DataChannel attaches in the background.
            assert_eq!(conn.channel.ensure_direct().await?, P2pPath::Direct);
            // Raw UDP echo: prove the unordered DataChannel feeds a real UdpChannel.
            let chan = conn
                .udp_channel_rx
                .take()
                .expect("udp rx present")
                .await
                .expect("udp channel delivered");
            web_sys::console::log_1(&"A: udp channel up".into());
            let (tx, mut rx) = chan.split();
            let msg = rx.next().await.expect("udp datagram");
            tx.unbounded_send(msg.as_ref()).expect("echo send");

            // Media receive: collect the full synthetic PCM stream.
            let endpoint = MediaEndpoint::from_channels(conn.channel, None, media_config()).await?;
            assert_eq!(endpoint.kind(), MediaTransportKind::Reliable);
            let (_media_tx, mut media_rx) = endpoint.split();
            let (frames, missing) = receive_pcm(&mut media_rx).await;
            assert_eq!(missing, 0, "media loss on a reliable transport");
            assert_eq!(frames.len(), MEDIA_FRAMES);
            for (i, frame) in frames.iter().enumerate() {
                assert_eq!(index_of(frame), i, "frame {i} in order");
                assert_eq!(frame.payload, pcm_frame(i), "frame {i} byte-exact");
            }
            drop((tx, rx));
            remote.shutdown_kernel().await
        });

    let client_a = DefaultNodeBuilder::default()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_stun_servers(citadel_sdk::test_common::BROWSER_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_node_type(NodeType::Peer)
        .build(kernel_a)
        .expect("build client A");

    // Client B: connect to server, then P2P to A
    let agg_b = PeerConnectionSetupAggregator::default()
        .with_peer_custom(uuid_a)
        .with_udp_mode(UdpMode::Enabled)
        .ensure_registered()
        .add();

    let settings_b = DefaultServerConnectionSettingsBuilder::transient_with_id(
        WS_SERVER,
        uuid_b,
        CertVerification::SelfSignedAccepted,
    )
    .with_udp_mode(UdpMode::Disabled)
    .build()
    .expect("build settings B");

    let kernel_b =
        PeerConnectionKernel::new(settings_b, agg_b, |mut connections, remote| async move {
            web_sys::console::log_1(&"B: connected".into());
            let mut conn = connections.recv().await.unwrap()?;
            log::info!(
                "Client B: P2P connected to peer cid={}",
                conn.channel.get_peer_cid()
            );
            web_sys::console::log_1(&"B: p2p connected, awaiting the direct path".into());
            assert_eq!(conn.channel.ensure_direct().await?, P2pPath::Direct);
            let chan = conn
                .udp_channel_rx
                .take()
                .expect("udp rx present")
                .await
                .expect("udp channel delivered");
            web_sys::console::log_1(&"B: udp channel up".into());
            let (tx, mut rx) = chan.split();
            tx.unbounded_send(b"udp over webrtc" as &[u8])
                .expect("send");
            assert_eq!(rx.next().await.expect("echo").as_ref(), b"udp over webrtc");

            // Media send: stream synthetic PCM frames, then EOS.
            let endpoint = MediaEndpoint::from_channels(conn.channel, None, media_config()).await?;
            let (mut media_tx, _media_rx) = endpoint.split();
            send_pcm(&mut media_tx).await?;
            // Give A time to drain before teardown.
            citadel_io::time::sleep(std::time::Duration::from_millis(1500)).await;
            drop((tx, rx));
            remote.shutdown_kernel().await
        });

    let client_b = DefaultNodeBuilder::default()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_stun_servers(citadel_sdk::test_common::BROWSER_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_node_type(NodeType::Peer)
        .build(kernel_b)
        .expect("build client B");

    // Run both clients concurrently in the single-threaded WASM runtime
    let (result_a, result_b) = futures::join!(client_a, client_b);
    result_a.expect("Client A failed");
    result_b.expect("Client B failed");
}
