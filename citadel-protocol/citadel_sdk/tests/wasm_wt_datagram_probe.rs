//! A browser's WebTransport against our post-quantum listener, in each browser engine.
//!
//! Every listener of ours admits post-quantum key exchange only (`citadel_wire::pq_tls`). A
//! browser's WebTransport session offers classical groups alone (Chromium 147 offers X25519,
//! P-256 and P-384 there, though its TCP TLS and plain HTTP/3 offer X25519MLKEM768), so:
//!
//! - the session's handshake is refused, and promptly: the browser says so in well under a second;
//! - a client with a WebTransport route and its server's WebSocket falls back to the WebSocket as
//!   soon as WebTransport fails, not after its head start, and has no datagram channel there (a
//!   browser's WebSocket carries none), so nothing rides the WebTransport session's datagrams.
//!
//! The day an engine offers the hybrid on WebTransport, the first test fails for that engine:
//! that is the signal to measure its datagrams (`engine_takes_wt_datagrams`) before relying on
//! them.
//!
//! The server is `wasm_test_server`; the page pins its certificate by the hash the script reads
//! from it at build time (`CITADEL_WT_CERT_SHA256_HEX`). Run via `ci/wasm-wt-datagram-test.sh`.
#![cfg(all(target_family = "wasm", feature = "localhost-testing"))]

use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use std::time::Duration;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

const SERVER: &str = "127.0.0.1:25522";
/// The test server's WebSocket, which the client falls back to.
const WEBSOCKET: &str = "ws://127.0.0.1:25522/";
const WEBTRANSPORT: &str = "https://127.0.0.1:25524/";
/// Test bound: how long the channel is awaited after connect.
const UDP_WAIT: Duration = Duration::from_secs(15);
/// Test bound, not a latency assertion: a refused handshake is answered at once, so a session that
/// is still pending after this long was not refused.
const REFUSED_WITHIN: Duration = Duration::from_secs(3);
/// WebTransport's head start over the WebSocket: far longer than the test allows, so the session
/// can only be up within `FALLS_BACK_WITHIN` if the failed WebTransport handed over at once.
const HEAD_START: Duration = Duration::from_secs(600);
/// Test bound: connect, sign in and report the channel, over the WebSocket.
const FALLS_BACK_WITHIN: Duration = Duration::from_secs(30);

fn certificate_hash() -> [u8; 32] {
    // Read at build time, as a page has no environment; any other build of the tests runs none.
    let Some(hex) = option_env!("CITADEL_WT_CERT_SHA256_HEX") else {
        panic!("built by ci/wasm-wt-datagram-test.sh, which sets the server's certificate hash");
    };
    let mut hash = [0u8; 32];
    for (i, byte) in hash.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).expect("a hex hash");
    }
    hash
}

fn now_ms() -> f64 {
    js_sys::Date::now()
}

/// A page's own WebTransport session to the server, pinned as a client pins it: whether it became
/// ready, and how long the browser took to say.
async fn raw_session() -> (Result<(), String>, f64) {
    let hash = js_sys::Uint8Array::from(&certificate_hash()[..]);
    let entry = js_sys::Object::new();
    let _ = js_sys::Reflect::set(&entry, &"algorithm".into(), &"sha-256".into());
    let _ = js_sys::Reflect::set(&entry, &"value".into(), &hash);
    let options = js_sys::Object::new();
    let hashes = js_sys::Array::of1(&entry);
    let _ = js_sys::Reflect::set(&options, &"serverCertificateHashes".into(), &hashes);
    let class = js_sys::Reflect::get(&js_sys::global(), &"WebTransport".into())
        .expect("WebTransport")
        .unchecked_into::<js_sys::Function>();
    let args = js_sys::Array::of2(&WEBTRANSPORT.into(), &options);
    let session = js_sys::Reflect::construct(&class, &args).expect("a WebTransport session");
    let ready = js_sys::Reflect::get(&session, &"ready".into())
        .expect("ready")
        .unchecked_into::<js_sys::Promise>();
    let started = now_ms();
    let bound = citadel_io::time::sleep(REFUSED_WITHIN);
    let outcome = futures::future::select(JsFuture::from(ready), Box::pin(bound)).await;
    let took = now_ms() - started;
    let result = match outcome {
        futures::future::Either::Left((Ok(_), _)) => Ok(()),
        futures::future::Either::Left((Err(e), _)) => Err(format!("{e:?}")),
        futures::future::Either::Right(_) => Err("still pending".to_string()),
    };
    if let Ok(close) = js_sys::Reflect::get(&session, &"close".into()) {
        let _ = close.unchecked_into::<js_sys::Function>().call0(&session);
    }
    (result, took)
}

/// Signs in with a WebTransport route and the server's WebSocket, UDP asked for: what carries the
/// datagram channel, if any, and how long the whole took.
async fn session_channel() -> (Option<(DatagramCarrier, u64)>, f64) {
    let (seen_tx, seen_rx) = citadel_io::tokio::sync::oneshot::channel();
    let settings = DefaultServerConnectionSettingsBuilder::transient(
        SERVER,
        CertVerification::SelfSignedAccepted,
    )
    .with_udp_mode(UdpMode::Enabled)
    .build()
    .expect("build settings");
    let kernel = SingleClientServerConnectionKernel::new(settings, |mut conn| async move {
        let udp = match conn.udp_channel_rx.take() {
            Some(rx) => citadel_io::time::timeout(UDP_WAIT, rx)
                .await
                .ok()
                .and_then(Result::ok),
            None => None,
        };
        let _ = seen_tx.send(udp.map(|udp| udp.split().0.carrier()));
        conn.remote.shutdown_kernel().await
    });
    let route = WebTransportEndpoint::parse(WEBTRANSPORT)
        .unwrap()
        .with_server_certificate_hash(certificate_hash());
    let routes = WebTransportRoutes::new(
        move |_websocket: &WebSocketEndpoint| Some(route.clone()),
        HEAD_START,
        WebTransportTimings {
            keep_alive: Duration::from_secs(2),
            max_idle: Duration::from_secs(10),
        },
    );
    let config = WasmClientConfig {
        use_tls: false,
        endpoint: Some(WEBSOCKET.to_string()),
        pre_built_stream: None,
        rtc_host: std::sync::Arc::new(NoRtcHost),
        webtransport: None,
    };
    let started = now_ms();
    let client = DefaultNodeBuilder::default()
        .with_link_manager(LinkManagerMode::Legacy)
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_max_security_level(citadel_sdk::test_common::localhost_max_security_level())
        .with_node_type(NodeType::Peer)
        .with_client_config(config)
        .with_webtransport_routes(routes)
        .build(kernel)
        .expect("build client");
    let ran = citadel_io::time::timeout(FALLS_BACK_WITHIN, client).await;
    let took = now_ms() - started;
    let ran = ran.expect("the session did not fall back to its WebSocket in time");
    if let Err(err) = ran {
        wasm_bindgen::throw_str(&format!("the session over its WebSocket failed: {err:?}"));
    }
    let carrier = seen_rx.await.expect("the session reported its channel");
    (carrier, took)
}

/// Control: admit a classical group on the test server's WebTransport listener
/// (`pq_tls::SHARED_LISTENER`) and the session becomes ready.
#[wasm_bindgen_test]
async fn a_browser_s_webtransport_is_refused_by_our_post_quantum_listener_at_once() {
    let (result, took) = raw_session().await;
    match result {
        Ok(()) => panic!(
            "this browser's WebTransport now offers a post-quantum group of ours and was admitted: \
             browsers' WebTransport can be turned on for it (owner decision of 2026-12-25, PR #564), \
             so update this test and the plan's decision 11 rather than silencing it"
        ),
        Err(why) => assert!(
            !why.contains("still pending"),
            "neither refused nor admitted within {REFUSED_WITHIN:?}"
        ),
    }
    assert!(took < REFUSED_WITHIN.as_millis() as f64, "took {took} ms");
}

/// Control: make the race wait out the head start after WebTransport fails
/// (`route_race::head_start_race`), and the session is not up in time.
#[wasm_bindgen_test]
async fn a_refused_webtransport_hands_over_to_the_websocket_at_once() {
    let (carrier, took) = session_channel().await;
    assert!(
        took < FALLS_BACK_WITHIN.as_millis() as f64,
        "took {took} ms"
    );
    assert_eq!(carrier, None, "a datagram channel over the WebSocket");
}
