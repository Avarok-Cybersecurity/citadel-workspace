//! Two in-page clients on a direct WebRTC route keep a relayed one warm beside it, and when the
//! direct route is lost the connection moves onto the relayed one at once: its path goes from
//! Direct to Turn and never reads ServerRelay, the standby's datagram channel becomes the
//! connection's UDP channel, and a call's media streams over it. Once the direct route works
//! again the connection moves back onto it, make-before-break, still never on ServerRelay, and
//! keeps a fresh standby beside it.
//!
//! The direct route's loss is the one thing a single headless Chrome cannot cause on the
//! network, so each client's WebRTC host is the production `PageRtcHost` behind a
//! [`CuttableHost`](cuttable_host::CuttableHost).
//!
//! Requires the `wasm_test_server` and a TURN server on 127.0.0.1:3478 (docker/wasm_p2p.yml), and
//! `nat-lab`, the build that claims the release the standby opens in (`WEBRTC_STANDBY_SINCE`).
#![cfg(all(target_family = "wasm", feature = "nat-lab"))]

use std::sync::Arc;
use std::time::Duration;

use citadel_io::tokio::sync::{oneshot, Barrier};
use citadel_sdk::media::{MediaEndpoint, MediaReceiver, MediaTransportKind};
use citadel_sdk::prefabs::client::peer_connection::PeerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use citadel_sdk::remote_ext::results::PeerConnectSuccess;
use futures::FutureExt;
use uuid::Uuid;
use wasm_bindgen_test::*;

#[path = "wasm_common/cuttable_host.rs"]
mod cuttable_host;
#[path = "wasm_common/media.rs"]
mod media;
use cuttable_host::{CuttableHost, Host};
#[path = "wasm_common/path_trace.rs"]
mod path_trace;
use media::{index_of, media_config, pcm_frame, receive_pcm, send_pcm, MEDIA_FRAMES};
use path_trace::{moves_onto, CutClock};

wasm_bindgen_test_configure!(run_in_browser);

const WS_SERVER: &str = "127.0.0.1:25522";
/// The TURN server docker/wasm_p2p.yml runs beside the server. Test credentials.
const TURN_URL: &str = "turn:127.0.0.1:3478";
/// Test bound: a relay-only WebRTC attempt and its probe, on loopback, with margin for CI.
const BOUND: Duration = Duration::from_secs(60);
/// Test bound: the promotion is immediate, so the path must be Turn this soon after the cut.
const PROMPTLY: Duration = Duration::from_secs(10);

fn turn() -> TurnRelayConfig {
    let server =
        TurnServerCredential::new(TURN_URL, "citadel", "standby-test", None).expect("a TURN url");
    TurnRelayConfig::new(vec![server], TurnPolicy::Fallback)
}

async fn within<T>(what: &str, bound: Duration, fut: impl std::future::Future<Output = T>) -> T {
    futures::select! {
        out = fut.fuse() => out,
        _ = citadel_io::time::sleep(bound).fuse() => panic!("{what}: not within {bound:?}"),
    }
}

/// Waits until the connection keeps a relayed standby beside its direct route.
async fn standby_kept(cell: &P2pPathCell) {
    within("a relayed standby kept", BOUND, async {
        while cell.warm_standby() != Some(P2pPath::Turn) {
            citadel_io::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
}

/// One end: waits for its direct route and the relayed standby beside it, cuts the direct route
/// when it is `cutter`'s end, follows the move onto the standby, and then carries a call over the
/// standby's datagram channel: `sends` streams the media, the other end receives it. Then, the
/// direct route working again, follows the move back onto it, its datagram channel and a fresh
/// standby beside it.
async fn one_end(
    end: &str,
    mut conn: PeerConnectSuccess<StackedRatchet>,
    cutter: Option<Arc<CuttableHost>>,
    sends: bool,
    clock: CutClock,
    both_kept: Arc<Barrier>,
) -> Result<(), NetworkError> {
    let first_udp = conn.udp_channel_rx.take().expect("UDP enabled");
    let _first_udp = first_udp.await.expect("the direct route's UDP channel");
    let mut restored = conn.channel.take_restored_udp().expect("restored channels");
    assert_eq!(conn.channel.ensure_direct().await?, P2pPath::Direct);
    let cell = conn.channel.p2p_path_cell();
    standby_kept(&cell).await;
    clock.note(end, "kept its warm standby");
    // The cut waits for BOTH ends' standbys. It once followed the cutter's own: an end that kept
    // its standby after the cut lost its route with none to take it, healed onto a new direct
    // route, and sat on it waiting for a move that could not come (run of 1024e88fe: B kept its
    // standby 10.5 s after the cut).
    within("the other end's warm standby", BOUND, both_kept.wait()).await;
    if let Some(cutter) = cutter {
        clock.cut_now();
        cutter.cut();
    }
    moves_onto(end, &cell, P2pPath::Turn, PROMPTLY, &clock).await;
    let udp = within("the standby's UDP channel", PROMPTLY, restored.recv())
        .await
        .expect("restored channels open");
    let (udp_tx, udp_rx) = oneshot::channel();
    let _ = udp_tx.send(udp);
    let endpoint = MediaEndpoint::from_channels(conn.channel, Some(udp_rx), media_config()).await?;
    assert_eq!(
        endpoint.kind(),
        MediaTransportKind::Unreliable,
        "the call's media is not on the standby's datagram channel"
    );
    let (mut media_tx, mut media_rx) = endpoint.split();
    if sends {
        send_pcm(&mut media_tx).await?;
    } else {
        received_intact(&mut media_rx).await;
    }
    moves_onto(end, &cell, P2pPath::Direct, BOUND, &clock).await;
    within("the direct route's UDP channel", PROMPTLY, restored.recv())
        .await
        .expect("restored channels open");
    standby_kept(&cell).await;
    // Long enough for the other end to see the same before teardown.
    citadel_io::time::sleep(Duration::from_millis(1500)).await;
    Ok(())
}

/// The call's media, received over a datagram channel: most frames, every one intact.
async fn received_intact(media_rx: &mut MediaReceiver) {
    let (frames, missing) = within("the call's media", BOUND, receive_pcm(media_rx)).await;
    // Datagrams may be lost; most must arrive, and every one that does must be intact.
    assert!(
        frames.len() * 2 >= MEDIA_FRAMES,
        "{} of {MEDIA_FRAMES} frames arrived ({missing} missing)",
        frames.len()
    );
    for frame in &frames {
        assert_eq!(
            frame.payload,
            pcm_frame(index_of(frame)),
            "a frame byte-exact"
        );
    }
}

fn client<K: NetKernel<StackedRatchet> + 'static>(
    host: &Arc<CuttableHost>,
    kernel: K,
) -> impl std::future::Future<Output = Result<K, NetworkError>> {
    let config = WasmClientConfig {
        use_tls: false,
        endpoint: None,
        pre_built_stream: None,
        rtc_host: Arc::new(Host(host.clone())),
        webtransport: None,
    };
    DefaultNodeBuilder::default()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_stun_servers(citadel_sdk::test_common::BROWSER_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_node_type(NodeType::Peer)
        .with_client_config(config)
        .build(kernel)
        .expect("build client")
}

#[wasm_bindgen_test]
async fn a_lost_direct_route_moves_onto_the_standby_and_back_and_the_call_follows() {
    std::panic::set_hook(Box::new(|info| {
        web_sys::console::error_1(&format!("TEST PANIC: {info}").into());
    }));
    citadel_logging::setup_log_no_panic_hook();
    let (uuid_a, uuid_b) = (Uuid::new_v4(), Uuid::new_v4());
    let (host_a, host_b) = (CuttableHost::new(), CuttableHost::new());
    let settings = |uuid| {
        DefaultServerConnectionSettingsBuilder::transient_with_id(
            WS_SERVER,
            uuid,
            CertVerification::SelfSignedAccepted,
        )
        .with_udp_mode(UdpMode::Disabled)
        .build()
        .expect("settings")
    };
    let aggregate = |peer| {
        PeerConnectionSetupAggregator::default()
            .with_peer_custom(peer)
            .with_udp_mode(UdpMode::Enabled)
            .with_turn_config(turn())
            .ensure_registered()
            .add()
    };
    let cutter = host_a.clone();
    let clock = CutClock::default();
    let clock_b = clock.clone();
    let both_kept = Arc::new(Barrier::new(2));
    let both_kept_b = both_kept.clone();
    let kernel_a = PeerConnectionKernel::new(
        settings(uuid_a),
        aggregate(uuid_b),
        |mut connections, remote| async move {
            let conn = connections.recv().await.unwrap()?;
            one_end("A (cuts)", conn, Some(cutter), true, clock, both_kept).await?;
            remote.shutdown_kernel().await
        },
    );
    let kernel_b = PeerConnectionKernel::new(
        settings(uuid_b),
        aggregate(uuid_a),
        |mut connections, remote| async move {
            let conn = connections.recv().await.unwrap()?;
            one_end("B", conn, None, false, clock_b, both_kept_b).await?;
            remote.shutdown_kernel().await
        },
    );
    let (a, b) = futures::join!(client(&host_a, kernel_a), client(&host_b, kernel_b));
    let _ = a.expect("client A");
    let _ = b.expect("client B");
}
