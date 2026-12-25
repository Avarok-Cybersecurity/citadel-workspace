//! A browser session's datagram channel over WebTransport, in each browser engine: the
//! pre-connect's full-size probe (`session_datagram_probe`) decides whether the session's own
//! datagrams carry it.
//!
//! - In an engine on the allow-list (`engine_takes_wt_datagrams`) the probe comes back and the
//!   channel rides the session's datagrams; in any other the page takes none.
//! - A path that drops full-size datagrams (here a shim on the page's datagram writer that drops
//!   every one of the budget's size, as a network with a small MTU does) fails the probe, and the
//!   session goes on without the channel.
//! - The writer comes from `createWritable()` where the browser has it, and from `writable`
//!   where it does not.
//!
//! The server is `wasm_test_server`; the page pins its certificate by the hash the script reads
//! from it at build time (`CITADEL_WT_CERT_SHA256_HEX`). Run via `ci/wasm-wt-datagram-test.sh`.
//! Its WebTransport listener admits `pq_tls::BROWSER_WEBTRANSPORT`: a browser's WebTransport
//! session offers no post-quantum group (Chromium 147 offers X25519, P-256 and P-384 there), so
//! it agrees X25519. Control: drop X25519 from that list and every session's opening handshake
//! fails.
#![cfg(all(target_family = "wasm", feature = "localhost-testing"))]

use citadel_sdk::prefabs::client::single_connection::SingleClientServerConnectionKernel;
use citadel_sdk::prefabs::client::DefaultServerConnectionSettingsBuilder;
use citadel_sdk::prelude::*;
use std::time::Duration;
use wasm_bindgen::JsValue;
use wasm_bindgen_test::*;

wasm_bindgen_test_configure!(run_in_browser);

const SERVER: &str = "127.0.0.1:25522";
/// Nothing listens here: the WebSocket route is closed, so the session crossed WebTransport.
const CLOSED_WEBSOCKET: &str = "ws://127.0.0.1:25529/";
const WEBTRANSPORT: &str = "https://127.0.0.1:25524/";
/// Test bound: how long the channel is awaited after connect.
const UDP_WAIT: Duration = Duration::from_secs(15);

/// What the page's datagram duplex is made to look like for one test.
#[derive(Clone, Copy)]
enum Shim {
    None,
    /// `createWritable()` present, counting its calls.
    CountCreateWritable,
    /// `createWritable` absent: only `writable`.
    NoCreateWritable,
    /// Every write of the full budget's size or more is dropped.
    DropFullSize,
}

const SHIM: &str = r#"
const desc = globalThis.__cwDatagrams ??
    Object.getOwnPropertyDescriptor(WebTransport.prototype, 'datagrams');
globalThis.__cwDatagrams = desc;
if (mode === 'none') {
  Object.defineProperty(WebTransport.prototype, 'datagrams', desc);
  return;
}
globalThis.__cwCreated = 0;
Object.defineProperty(WebTransport.prototype, 'datagrams', { configurable: true, get() {
  const duplex = desc.get.call(this);
  if (duplex.__cwShimmed) return duplex;
  duplex.__cwShimmed = true;
  const proto = Object.getPrototypeOf(duplex);
  const base = () => typeof proto.createWritable === 'function'
    ? proto.createWritable.call(duplex)
    : Object.getOwnPropertyDescriptor(proto, 'writable').get.call(duplex);
  const set = (name, value) => Object.defineProperty(duplex, name, { configurable: true, value });
  if (mode === 'count') set('createWritable', () => { globalThis.__cwCreated += 1; return base(); });
  if (mode === 'absent') { const w = base(); set('createWritable', undefined); set('writable', w); }
  if (mode === 'drop') {
    const inner = base().getWriter();
    set('createWritable', undefined);
    set('writable', new WritableStream({ write(c) { if (c.byteLength < 1200) return inner.write(c); } }));
  }
  return duplex;
}});
"#;

fn shim(shim: Shim) {
    let mode = match shim {
        Shim::None => "none",
        Shim::CountCreateWritable => "count",
        Shim::NoCreateWritable => "absent",
        Shim::DropFullSize => "drop",
    };
    js_sys::Function::new_with_args("mode", SHIM)
        .call1(&JsValue::NULL, &mode.into())
        .expect("the shim installs");
}

fn create_writable_calls() -> f64 {
    js_sys::Reflect::get(&js_sys::global(), &"__cwCreated".into())
        .ok()
        .and_then(|calls| calls.as_f64())
        .unwrap_or(0.0)
}

fn engine_allowed() -> bool {
    let agent = js_sys::Reflect::get(&js_sys::global(), &"navigator".into())
        .and_then(|navigator| js_sys::Reflect::get(&navigator, &"userAgent".into()))
        .ok()
        .and_then(|agent| agent.as_string())
        .unwrap_or_default();
    engine_takes_wt_datagrams(&agent)
}

fn pinned_route() -> WebTransportEndpoint {
    // Read at build time, as a page has no environment; any other build of the tests runs none.
    let Some(hex) = option_env!("CITADEL_WT_CERT_SHA256_HEX") else {
        panic!("built by ci/wasm-wt-datagram-test.sh, which sets the server's certificate hash");
    };
    let mut hash = [0u8; 32];
    for (i, byte) in hash.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).expect("a hex hash");
    }
    WebTransportEndpoint::parse(WEBTRANSPORT)
        .unwrap()
        .with_server_certificate_hash(hash)
}

/// Signs in over WebTransport with UDP asked for; what carries the datagram channel, if any.
async fn session_channel(with: Shim) -> Option<(DatagramCarrier, u64)> {
    shim(with);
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
    let route = pinned_route();
    let routes = WebTransportRoutes::new(
        move |_websocket: &WebSocketEndpoint| Some(route.clone()),
        Duration::from_secs(600),
        WebTransportTimings {
            keep_alive: Duration::from_secs(2),
            max_idle: Duration::from_secs(10),
        },
    );
    let config = WasmClientConfig {
        use_tls: false,
        endpoint: Some(CLOSED_WEBSOCKET.to_string()),
        pre_built_stream: None,
        rtc_host: std::sync::Arc::new(NoRtcHost),
        webtransport: None,
    };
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
    let ran = client.await;
    shim(Shim::None);
    ran.expect("the session crossed WebTransport");
    seen_rx.await.expect("the session reported its channel")
}

#[wasm_bindgen_test]
async fn the_probe_proves_the_sessions_datagrams_in_an_allowed_engine() {
    let carrier = session_channel(Shim::None).await;
    match engine_allowed() {
        true => assert_eq!(carrier, Some((DatagramCarrier::Link, 0))),
        false => assert_ne!(carrier.map(|c| c.0), Some(DatagramCarrier::Link)),
    }
}

#[wasm_bindgen_test]
async fn a_path_that_drops_full_size_datagrams_fails_the_probe() {
    let carrier = session_channel(Shim::DropFullSize).await;
    assert_ne!(carrier.map(|c| c.0), Some(DatagramCarrier::Link));
}

#[wasm_bindgen_test]
async fn the_writer_comes_from_create_writable_where_there_is_one() {
    if !engine_allowed() {
        return;
    }
    let carrier = session_channel(Shim::CountCreateWritable).await;
    assert_eq!(carrier, Some((DatagramCarrier::Link, 0)));
    assert!(
        create_writable_calls() >= 1.0,
        "createWritable was not used"
    );
}

#[wasm_bindgen_test]
async fn the_writer_comes_from_writable_where_create_writable_is_absent() {
    if !engine_allowed() {
        return;
    }
    let carrier = session_channel(Shim::NoCreateWritable).await;
    assert_eq!(carrier, Some((DatagramCarrier::Link, 0)));
}
