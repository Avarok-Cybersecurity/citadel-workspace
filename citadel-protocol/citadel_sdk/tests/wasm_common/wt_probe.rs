//! The browser probe's sessions (wasm_wt_datagram_probe.rs): a page's own WebTransport session
//! to `wasm_test_server`, a client signing in with a WebTransport route, and the arm this page's
//! engine was measured to take.

use crate::wt_shim::{self, Shim};
use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use std::time::Duration;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::JsFuture;

pub const SERVER: &str = "127.0.0.1:25522";
/// The test server's WebSocket, which the client falls back to.
pub const WEBSOCKET: &str = "ws://127.0.0.1:25522/";
pub const WEBTRANSPORT: &str = "https://127.0.0.1:25524/";
/// Test bound: how long the channel is awaited after connect.
pub const UDP_WAIT: Duration = Duration::from_secs(15);
/// Test bound, not a latency assertion: a handshake on loopback is answered at once, either way, so
/// a session still pending after this long was neither refused nor admitted.
pub const ANSWERED_WITHIN: Duration = Duration::from_secs(3);
/// WebTransport's head start over the WebSocket: far longer than the test allows, so the session
/// can only be up within `SIGNED_IN_WITHIN` if the failed WebTransport handed over at once.
pub const HEAD_START: Duration = Duration::from_secs(600);
/// Test bound: connect, sign in and report the channel.
pub const SIGNED_IN_WITHIN: Duration = Duration::from_secs(30);

pub fn certificate_hash() -> [u8; 32] {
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
pub enum Arm {
    /// Offers no post-quantum group on WebTransport: refused, and falls back to the WebSocket.
    Refused,
    /// Offers the hybrid: admitted, and its datagrams ride the session.
    Admitted,
}

pub fn arm() -> Arm {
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

pub fn now_ms() -> f64 {
    js_sys::Date::now()
}

/// A page's own WebTransport session to the server, pinned as a client pins it: whether it became
/// ready, and how long the browser took to say.
pub async fn raw_session() -> (Result<(), String>, f64) {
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

/// Signs in with a WebTransport route and the server's WebSocket, UDP asked for, the page's
/// datagram duplex shimmed `with`: what carries the datagram channel, if any, and how long the
/// whole took.
pub async fn session_channel(with: Shim) -> (Option<(DatagramCarrier, u64)>, f64) {
    wt_shim::install(with);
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
    wt_shim::install(Shim::None);
    let ran = ran.expect("the session was not signed in in time");
    if let Err(err) = ran {
        wasm_bindgen::throw_str(&format!("the session failed: {err:?}"));
    }
    let carrier = seen_rx.await.expect("the session reported its channel");
    (carrier, took)
}

/// In an engine admitted to WebTransport, the session's datagram channel as `with` leaves it; in
/// Chromium, refused, the shim never meets a session and the channel is not on one.
pub async fn shimmed(with: Shim) -> Option<Option<(DatagramCarrier, u64)>> {
    let arm = arm();
    let (carrier, _) = session_channel(with).await;
    match arm {
        Arm::Refused => {
            assert_eq!(carrier, None, "a datagram channel over the WebSocket");
            None
        }
        Arm::Admitted => Some(carrier),
    }
}
