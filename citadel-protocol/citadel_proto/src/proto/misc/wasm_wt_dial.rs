//! How a page dials a server over WebTransport: the route raced against the WebSocket, and the
//! options that pin a route's certificate.

use js_sys::{Array, Object, Reflect, Uint8Array};
use std::io;
use wasm_bindgen::JsValue;

/// `WebTransportOptions` trusting a certificate whose DER has one of `hashes` (SHA-256).
pub(crate) fn pinned(hashes: &[[u8; 32]]) -> JsValue {
    let list = Array::new();
    for hash in hashes {
        let entry = Object::new();
        let _ = Reflect::set(&entry, &"algorithm".into(), &"sha-256".into());
        let _ = Reflect::set(&entry, &"value".into(), &Uint8Array::from(&hash[..]));
        list.push(&entry);
    }
    let options = Object::new();
    let _ = Reflect::set(&options, &"serverCertificateHashes".into(), &list);
    options.into()
}

/// Dial the server known as `endpoint`: its WebTransport route raced against its WebSocket when
/// `routes` name one and the page has WebTransport (`route_race`), the WebSocket alone otherwise.
pub(crate) async fn connect_web(
    routes: Option<citadel_io::WebTransportRoutes>,
    endpoint: &citadel_io::WebSocketEndpoint,
) -> io::Result<super::wasm_stream::WasmStream> {
    use super::wasm_stream::{WasmStream, WasmWebSocketStream};
    use super::wasm_stream_wt::WasmWebTransportStream;
    let websocket = || async {
        WasmWebSocketStream::connect(endpoint.as_str())
            .await
            .map(WasmStream::WebSocket)
    };
    let route = routes
        .as_ref()
        .filter(|_| WasmWebTransportStream::supported())
        .and_then(|routes| Some((routes.route_for(endpoint)?, routes.head_start())));
    let Some((route, head_start)) = route else {
        return websocket().await;
    };
    let webtransport = async {
        WasmWebTransportStream::connect_pinned(route.as_str(), route.server_certificate_hashes())
            .await
            .map(WasmStream::WebTransport)
    };
    let (stream, taken) = super::route_race::race(webtransport, websocket, head_start).await?;
    log::debug!(target: "citadel", "C2S to {endpoint} over {taken:?}");
    Ok(stream)
}
