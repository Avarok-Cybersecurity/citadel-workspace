//! A browser's WebTransport against our post-quantum listener (`citadel_wire::pq_tls`), in each
//! browser engine, each held to what it was measured to do (2026-12-25, Playwright 1.59):
//!
//! - Chromium (147) offers classical groups alone on WebTransport (X25519, P-256, P-384), though
//!   its TCP TLS and plain HTTP/3 offer X25519MLKEM768. Its session is refused, promptly, and a
//!   client with a WebTransport route and its server's WebSocket falls back to the WebSocket as
//!   soon as WebTransport fails, not after its head start, with no datagram channel there (a
//!   browser's WebSocket carries none).
//! - WebKit (26.4) and Firefox (148) offer the hybrid. Their session is admitted, promptly, and
//!   the client's datagram channel rides the session's own datagrams.
//!
//! The engine is read from `navigator.userAgent` by the SDK's own `engine_of`; an engine it does
//! not name fails the tests rather than taking either arm. The day Chromium offers the hybrid on
//! WebTransport, its arm fails: the signal that browsers' WebTransport can be turned on for it.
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
/// Test bound, not a latency assertion: a handshake on loopback is answered at once, either way, so
/// a session still pending after this long was neither refused nor admitted.
const ANSWERED_WITHIN: Duration = Duration::from_secs(3);
/// WebTransport's head start over the WebSocket: far longer than the test allows, so the session
/// can only be up within `SIGNED_IN_WITHIN` if the failed WebTransport handed over at once.
const HEAD_START: Duration = Duration::from_secs(600);
/// Test bound: connect, sign in and report the channel.
const SIGNED_IN_WITHIN: Duration = Duration::from_secs(30);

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

/// What this page's engine was measured to do with our listener.
#[derive(Debug, PartialEq)]
enum Arm {
    /// Offers no post-quantum group on WebTransport: refused, and falls back to the WebSocket.
    Refused,
    /// Offers the hybrid: admitted, and its datagrams ride the session.
    Admitted,
}

fn arm() -> Arm {
    let agent = js_sys::Reflect::get(&js_sys::global(), &"navigator".into())
        .and_then(|navigator| js_sys::Reflect::get(&navigator, &"userAgent".into()))
        .ok()
        .and_then(|agent| agent.as_string())
        .expect("navigator.userAgent");
    match engine_of(&agent) {
        BrowserEngine::Chromium => Arm::Refused,
        BrowserEngine::WebKit | BrowserEngine::Gecko => Arm::Admitted,
        BrowserEngine::Other => panic!("no measured arm for this engine: {agent}"),
    }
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
    let bound = citadel_io::time::sleep(ANSWERED_WITHIN);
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
    let ran = citadel_io::time::timeout(SIGNED_IN_WITHIN, client).await;
    let took = now_ms() - started;
    let ran = ran.expect("the session was not signed in in time");
    if let Err(err) = ran {
        wasm_bindgen::throw_str(&format!("the session failed: {err:?}"));
    }
    let carrier = seen_rx.await.expect("the session reported its channel");
    (carrier, took)
}

/// Controls: admit X25519 on the test server's WebTransport listener (`pq_tls::SHARED_LISTENER`)
/// and Chromium's session is admitted; drop X25519MLKEM768 from it and WebKit's and Firefox's are
/// refused.
#[wasm_bindgen_test]
async fn a_browser_s_webtransport_is_answered_by_our_post_quantum_listener_as_its_engine_was_measured(
) {
    let arm = arm();
    let (result, took) = raw_session().await;
    if let Err(why) = &result {
        assert!(
            !why.contains("still pending"),
            "neither refused nor admitted within {ANSWERED_WITHIN:?}"
        );
    }
    match (arm, result) {
        (Arm::Refused, Ok(())) => panic!(
            "this browser's WebTransport now offers a post-quantum group of ours and was admitted: \
             browsers' WebTransport can be turned on for it (owner decision of 2026-12-25, PR #564), \
             so update this test and the plan's decision 11 rather than silencing it"
        ),
        (Arm::Admitted, Err(why)) => {
            panic!("this engine offered the hybrid when measured, and was refused now: {why}")
        }
        (Arm::Refused, Err(_)) | (Arm::Admitted, Ok(())) => {}
    }
    assert!(took < ANSWERED_WITHIN.as_millis() as f64, "took {took} ms");
}

/// Controls: make the race wait out the head start after WebTransport fails
/// (`route_race::head_start_race`) and Chromium's session is not up in time; take WebKit and Gecko
/// off `WT_DATAGRAM_ENGINES` and theirs has no datagram channel on the session.
#[wasm_bindgen_test]
async fn a_session_signs_in_at_once_and_its_datagrams_go_as_its_engine_was_measured() {
    let arm = arm();
    let (carrier, took) = session_channel().await;
    assert!(took < SIGNED_IN_WITHIN.as_millis() as f64, "took {took} ms");
    match arm {
        Arm::Refused => assert_eq!(carrier, None, "a datagram channel over the WebSocket"),
        Arm::Admitted => assert_eq!(
            carrier,
            Some((DatagramCarrier::Link, 0)),
            "the channel rides the WebTransport session's datagrams"
        ),
    }
}
