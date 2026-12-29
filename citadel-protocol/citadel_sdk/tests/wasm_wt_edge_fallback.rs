//! A hosted workspace's browser path, the day its relay's WebTransport edge is switched on (owner
//! decision D1: until then no browser dials the edge, so this guards that future path), as
//! `agent_node::tenant_webtransport_routes` sets the in-page agent up: WebTransport to the edge
//! first, the workspace's WebSocket after a head start or as soon as WebTransport fails.
//!
//! The edge admits post-quantum key exchange alone. Chromium's WebTransport offers no post-quantum
//! group, so the edge refuses it and the session must hand over to its WebSocket at once; WebKit
//! and Firefox offer the hybrid, so the edge admits them and relays the session to the same
//! WebSocket. Either way two browser clients, routed to a real, locally built `citadel-wt-edge`
//! (pinned by its certificate's hash) with a head start far longer than the test, sign in to
//! `wasm_test_server` within `CONNECTED_WITHIN`, then register and connect P2P, exchange a chat
//! message each way, and run a P2P stream round trip of PCM-sized frames, each echoed and checked
//! byte for byte. That stream is a STAND-IN for a call: the UI's calls ride WebRTC media, which a
//! page test of the SDK does not run; here the frames cross the relayed P2P channel a call's
//! signalling and fallback media use. Which way each engine went is read from the edge's log by
//! the driver, scripts/test-wt-edge-browser-fallback.sh, which also builds and starts the edge and
//! the server and sets `CITADEL_WT_EDGE_URL` and `CITADEL_WT_EDGE_CERT_SHA256_HEX` at build time.
//!
//! Control: give the race a fallback that waits out its head start after WebTransport fails
//! (`route_race::head_start_race`) and Chromium's clients are not up within the bound.
#![cfg(all(target_family = "wasm", feature = "localhost-testing"))]

use citadel_sdk::prefabs::client::peer_connection::PeerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use futures::StreamExt;
use std::time::Duration;
use uuid::Uuid;
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

const SERVER: &str = "127.0.0.1:25522";
const WEBSOCKET: &str = "ws://127.0.0.1:25522/";
/// WebTransport's head start over the WebSocket: far longer than the test, so a client is up in
/// time only if the refused WebTransport handed over at once.
const HEAD_START: Duration = Duration::from_secs(600);
/// Test bound: from the client starting to its session signed in, through the edge or over the
/// WebSocket after its refusal (under 1.3 s locally either way). A fallback that waits on the
/// refused edge cannot meet it.
const CONNECTED_WITHIN: Duration = Duration::from_secs(5);
/// The call's stand-in: frames each way, round trip by round trip.
const CALL_FRAMES: usize = 50;
const CALL_FRAME_BYTES: usize = 3840;
/// Test bound: the whole exchange, so a hang fails with a message instead of the runner's timeout.
const EXCHANGE_WITHIN: Duration = Duration::from_secs(90);

fn edge_route() -> WebTransportEndpoint {
    // Read at build time, as a page has no environment; any other build of the tests runs none.
    let (Some(url), Some(hex)) = (
        option_env!("CITADEL_WT_EDGE_URL"),
        option_env!("CITADEL_WT_EDGE_CERT_SHA256_HEX"),
    ) else {
        panic!("built by scripts/test-wt-edge-browser-fallback.sh, which names the edge");
    };
    let mut hash = [0u8; 32];
    for (i, byte) in hash.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).expect("a hex hash");
    }
    WebTransportEndpoint::parse(url)
        .expect("the edge's URL")
        .with_server_certificate_hash(hash)
}

/// Fails the test if the session took longer than `CONNECTED_WITHIN` to sign in.
fn assert_in_time(who: &str, started: f64) {
    let took = js_sys::Date::now() - started;
    web_sys::console::log_1(&format!("{who}: signed in in {took:.0} ms").into());
    assert!(
        took < CONNECTED_WITHIN.as_millis() as f64,
        "{who} signed in after {took:.0} ms, not within {CONNECTED_WITHIN:?}"
    );
}

/// One call frame: 20 ms of 48 kHz stereo PCM16, numbered so order and content are checked.
fn call_frame(i: usize) -> Vec<u8> {
    (0..CALL_FRAME_BYTES).map(|b| (i * 31 + b) as u8).collect()
}

async fn client(me: Uuid, peer: Uuid, caller: bool) -> Result<(), NetworkError> {
    let started = js_sys::Date::now();
    let who = if caller { "caller" } else { "callee" };
    let peers = PeerConnectionSetupAggregator::default()
        .with_peer_custom(peer)
        .with_udp_mode(UdpMode::Disabled)
        .ensure_registered()
        .add();
    let settings = DefaultServerConnectionSettingsBuilder::transient_with_id(
        SERVER,
        me,
        CertVerification::SelfSignedAccepted,
    )
    .with_udp_mode(UdpMode::Disabled)
    .build()
    .expect("build settings");
    let kernel =
        PeerConnectionKernel::new(settings, peers, move |mut connections, remote| async move {
            assert_in_time(who, started);
            let conn = connections.recv().await.expect("a peer connection")?;
            let (mut tx, mut rx) = conn.channel.split();
            let (say, hear): (&[u8], &[u8]) = match caller {
                true => (b"hello from the caller", b"hello from the callee"),
                false => (b"hello from the callee", b"hello from the caller"),
            };
            tx.send(say).await?;
            assert_eq!(rx.next().await.expect("a chat message").as_ref(), hear);
            for i in 0..CALL_FRAMES {
                match caller {
                    true => {
                        tx.send(call_frame(i)).await?;
                        let echoed = rx.next().await.expect("an echoed call frame");
                        assert_eq!(echoed.as_ref(), call_frame(i).as_slice(), "call frame {i}");
                    }
                    false => {
                        let frame = rx.next().await.expect("a call frame");
                        tx.send(frame.as_ref()).await?;
                    }
                }
            }
            web_sys::console::log_1(
                &format!("{who}: chat and {CALL_FRAMES} call frames crossed").into(),
            );
            remote.shutdown_kernel().await
        });
    let route = edge_route();
    let routes = WebTransportRoutes::new(
        move |_websocket: &WebSocketEndpoint| Some(route.clone()),
        HEAD_START,
        WebTransportTimings {
            keep_alive: Duration::from_secs(2),
            max_idle: Duration::from_secs(10),
        },
    );
    DefaultNodeBuilder::default()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_stun_servers(citadel_sdk::test_common::BROWSER_STUN_SERVERS)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_node_type(NodeType::Peer)
        .with_client_config(WasmClientConfig {
            use_tls: false,
            endpoint: Some(WEBSOCKET.to_string()),
            pre_built_stream: None,
            rtc_host: std::sync::Arc::new(NoRtcHost),
            webtransport: None,
        })
        .with_webtransport_routes(routes)
        .build(kernel)
        .expect("build client")
        .await
        .map(|_| ())
}

#[wasm_bindgen_test]
async fn a_browser_on_the_edge_route_signs_in_at_once_and_chats_and_calls() {
    std::panic::set_hook(Box::new(|info| {
        web_sys::console::error_1(&format!("TEST PANIC: {info}").into());
    }));
    let (caller, callee) = (Uuid::new_v4(), Uuid::new_v4());
    let both = futures::future::join(client(caller, callee, true), client(callee, caller, false));
    let (a, b) = citadel_io::time::timeout(EXCHANGE_WITHIN, both)
        .await
        .expect("the exchange finished in time");
    a.expect("the caller");
    b.expect("the callee");
}
