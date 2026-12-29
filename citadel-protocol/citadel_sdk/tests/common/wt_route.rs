//! A server's WebTransport route for the C2S tests: a listener on a loopback port with a fresh
//! self-signed certificate, and client routes that name it for the server's WebSocket URL.

use citadel_io::{WebSocketEndpoint, WebTransportEndpoint};
use citadel_sdk::prelude::*;
use std::net::{SocketAddr, TcpListener, UdpSocket};
use std::time::Duration;

/// Test values: a keep-alive well inside the idle timeout; a head start short enough that the
/// fallback test does not wait the product's seconds.
pub const TIMINGS: WebTransportTimings = WebTransportTimings {
    keep_alive: Duration::from_secs(1),
    max_idle: Duration::from_secs(10),
};
pub const HEAD_START: Duration = Duration::from_millis(500);

pub fn free_udp_port() -> u16 {
    UdpSocket::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

pub fn closed_tcp_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

pub fn webtransport_listen(port: u16) -> WebTransportListen {
    let cert = rcgen::generate_simple_self_signed(vec!["127.0.0.1".to_string()]).unwrap();
    WebTransportListen {
        addr: SocketAddr::from(([127, 0, 0, 1], port)),
        certificate_chain_der: vec![cert.cert.der().to_vec()],
        private_key_pkcs8_der: cert.signing_key.serialize_der(),
        timings: TIMINGS,
    }
}

/// Routes naming `https://127.0.0.1:{port}/acme`, `port` read at each dial, so a test can move a
/// session's next heal elsewhere.
pub fn routes_via(port: std::sync::Arc<std::sync::atomic::AtomicU16>) -> WebTransportRoutes {
    WebTransportRoutes::new(
        move |_websocket: &WebSocketEndpoint| {
            let port = port.load(std::sync::atomic::Ordering::SeqCst);
            WebTransportEndpoint::parse(&format!("https://127.0.0.1:{port}/acme")).ok()
        },
        HEAD_START,
        TIMINGS,
    )
}

/// Routes naming `https://127.0.0.1:{port}/acme` for every server, or no route at all.
pub fn routes_to(port: Option<u16>) -> WebTransportRoutes {
    WebTransportRoutes::new(
        move |_websocket: &WebSocketEndpoint| {
            let port = port?;
            WebTransportEndpoint::parse(&format!("https://127.0.0.1:{port}/acme")).ok()
        },
        HEAD_START,
        TIMINGS,
    )
}
