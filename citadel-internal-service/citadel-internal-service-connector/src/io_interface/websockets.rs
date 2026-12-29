use crate::io_interface::IOInterface;
use async_trait::async_trait;
use citadel_internal_service_types::InternalServicePayload;
// The `log` FACADE, not citadel_logging (which wraps tracing). The WASM client
// installs console_log -- a log-facade logger -- and no tracing subscriber
// anywhere, so every `log::` macro here went nowhere in the browser. The
// dependency was already added for this fix; the `use` was never changed.
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};
use futures::{FutureExt, Sink, SinkExt, Stream, StreamExt};
use log;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use crate::io_interface::handshake_guard::{handshake_check, Arrival, HostPolicy};
use crate::io_interface::handshake_log::log_handshake_failure;
use crate::io_interface::legacy_wss_bridge::LegacyWssBridge;
use crate::io_interface::local_owner::{Caller, Connection, OwnerCheck, Protocol, NOT_YOUR_AGENT};
use crate::io_interface::origin_policy::OriginPolicy;
use citadel_io::tokio::io::{AsyncRead, AsyncWrite, Interest, ReadBuf};
use citadel_io::tokio::net::{TcpListener, TcpStream};
use citadel_io::tokio::sync::Semaphore;
use std::io;
use tokio_tungstenite::{
    accept_hdr_async,
    tungstenite::protocol::{frame::coding::CloseCode, CloseFrame},
    tungstenite::{Error as TungsteniteError, Message},
    WebSocketStream,
};

/// What the WebSocket runs over: a bare socket (`--no-tls`, behind the dev container's proxy),
/// or, during the bridge only, TLS (legacy_wss_bridge.rs).
///
/// An enum rather than a generic parameter because the sink and stream types
/// are named in `IOInterface`'s associated types; making them generic would
/// spread a parameter through the whole interface for a choice made per connection.
pub enum AgentTransport {
    Plain(TcpStream),
    /// LEGACY WSS BRIDGE: removed with legacy_wss_bridge.rs.
    Tls(Box<tokio_rustls::server::TlsStream<TcpStream>>),
}

impl AsyncRead for AgentTransport {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        match self.get_mut() {
            AgentTransport::Plain(inner) => Pin::new(inner).poll_read(cx, buf),
            AgentTransport::Tls(inner) => Pin::new(inner.as_mut()).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for AgentTransport {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        match self.get_mut() {
            AgentTransport::Plain(inner) => Pin::new(inner).poll_write(cx, buf),
            AgentTransport::Tls(inner) => Pin::new(inner.as_mut()).poll_write(cx, buf),
        }
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match self.get_mut() {
            AgentTransport::Plain(inner) => Pin::new(inner).poll_flush(cx),
            AgentTransport::Tls(inner) => Pin::new(inner.as_mut()).poll_flush(cx),
        }
    }
    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        match self.get_mut() {
            AgentTransport::Plain(inner) => Pin::new(inner).poll_shutdown(cx),
            AgentTransport::Tls(inner) => Pin::new(inner.as_mut()).poll_shutdown(cx),
        }
    }
}

pub struct WebSocketInterface {
    /// Taken when the accept loop starts, so it can move into that task.
    listener: Option<TcpListener>,
    origins: OriginPolicy,
    /// The Host values each transport admits (handshake_guard.rs), fixed at bind.
    hosts: HostPolicy,
    /// Which arrivals this listener serves.
    listening: Listening,
    /// Whose connections this listener serves (local_owner).
    owners: OwnerCheck,
    /// Completed handshakes, in the order they finished.
    incoming: Option<UnboundedReceiver<(WebSocketSink, WebSocketStream_)>>,
}

/// How long a peer may take to finish the WebSocket upgrade.
///
/// A browser completes it in milliseconds. This is generous for a loaded
/// machine and still bounded, which is the whole point: the handshake used to
/// have no limit at all.
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

/// Whether a refused page's handshake is completed, Origin and Host checks included, and closed
/// with `NOT_YOUR_AGENT`. `false` drops the connection instead.
const TELL_A_REFUSED_PAGE: bool = true;
/// How many are being told at once; further ones are dropped.
const MOST_TOLD_AT_ONCE: usize = 16;
const TELLING_TIMEOUT: Duration = Duration::from_secs(2);

impl WebSocketInterface {
    /// Bind plain `ws://` for pages behind a same-origin proxy, admitting only handshakes the
    /// guards permit (handshake_guard.rs, `Arrival::Plain`). Only for `--no-tls`, the dev
    /// container: hosted pages use WebTransport.
    ///
    /// The policy is a required argument rather than an option with a default:
    /// the convenient default is `Any`, which is exactly the hole this closes,
    /// and a caller that has not thought about it should be made to.
    pub async fn new(
        addr: SocketAddr,
        origins: OriginPolicy,
        owners: OwnerCheck,
    ) -> std::io::Result<Self> {
        Self::bind(addr, origins, Listening::DevProxy, owners).await
    }

    /// Bind the loopback listener: the native path (plain ws, refused to any request with an
    /// Origin, `Arrival::Native`) and, while `bridge` is given, the legacy
    /// `wss://<bridge name>` for UIs and agents in the field (legacy_wss_bridge.rs).
    pub async fn new_loopback(
        addr: SocketAddr,
        origins: OriginPolicy,
        bridge: Option<LegacyWssBridge>,
        owners: OwnerCheck,
    ) -> std::io::Result<Self> {
        Self::bind(addr, origins, Listening::Loopback(bridge), owners).await
    }

    async fn bind(
        addr: SocketAddr,
        origins: OriginPolicy,
        listening: Listening,
        owners: OwnerCheck,
    ) -> std::io::Result<Self> {
        let listener = TcpListener::bind(addr).await?;
        let port = listener.local_addr()?.port();
        let bridge_name = match &listening {
            Listening::Loopback(Some(bridge)) => Some(bridge.name()),
            _ => None,
        };
        let hosts = HostPolicy::for_listener(port, &origins, bridge_name);
        Ok(Self {
            listener: Some(listener),
            origins,
            hosts,
            listening,
            owners,
            incoming: None,
        })
    }

    /// The bound address, while the listener has not yet been moved into the
    /// accept task. Tests bind port 0 and need to learn what they got.
    pub fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.listener
            .as_ref()
            .ok_or_else(|| std::io::Error::other("the listener has moved into the accept task"))?
            .local_addr()
    }
}

/// What a listener serves.
#[derive(Clone)]
enum Listening {
    /// `--no-tls`: pages behind the dev container's same-origin proxy (`Arrival::Plain`).
    DevProxy,
    /// The loopback listener: the native path, and the legacy wss bridge while it is `Some`.
    Loopback(Option<LegacyWssBridge>),
}

/// The transport a connection arrived on. On the loopback listener a connection opening with
/// a TLS ClientHello is the bridge's (refused when the bridge is gone); anything else is the
/// native path.
async fn arrive(stream: TcpStream, listening: &Listening) -> io::Result<(AgentTransport, Arrival)> {
    match listening {
        Listening::DevProxy => Ok((AgentTransport::Plain(stream), Arrival::Plain)),
        Listening::Loopback(bridge) => {
            if !LegacyWssBridge::opens_with_tls(&stream).await? {
                return Ok((AgentTransport::Plain(stream), Arrival::Native));
            }
            let bridge = bridge.as_ref().ok_or_else(|| {
                io::Error::other("TLS on the loopback listener without the bridge")
            })?;
            Ok((
                AgentTransport::Tls(Box::new(bridge.accept(stream).await?)),
                Arrival::Bridge,
            ))
        }
    }
}

/// The client of `stream`, before a byte of it is read.
struct TcpCaller<'a> {
    connection: Connection,
    stream: &'a TcpStream,
}

impl Caller for TcpCaller<'_> {
    fn connection(&self) -> Connection {
        self.connection
    }

    /// Whatever it sent before. Nothing is read.
    fn has_gone(&self) -> bool {
        self.stream
            .ready(Interest::READABLE)
            .now_or_never()
            .is_some_and(|ready| ready.is_ok_and(|ready| ready.is_read_closed()))
    }
}

/// Everything a refused page is told.
fn turned_away() -> CloseFrame<'static> {
    CloseFrame {
        code: CloseCode::from(NOT_YOUR_AGENT),
        reason: "".into(),
    }
}

/// The browser interface must never claim its caller can already read local
/// files: that constant is the whole of the `SendFile` path confinement, and
/// flipping it re-opens an arbitrary-file-read to page script in one character.
///
/// Asserted at COMPILE time, not in a test. The first version of this was a
/// `#[test]` behind `#[cfg(feature = "websockets")]` -- and the connector has
/// `default = []` while CI runs a bare `cargo nextest run`, so it was filtered
/// out of every run that mattered. It passed by never executing, which is the
/// failure mode this repository keeps finding. A `const` assertion fails the
/// BUILD of the very module whose behaviour it constrains, so it cannot be
/// skipped by a feature set or a test filter.
const _: () = assert!(
    !<WebSocketInterface as IOInterface>::CALLER_CAN_ALREADY_READ_LOCAL_FILES,
    "page script cannot read the filesystem; crediting it with that access \
     would let a SendFile name any path on the machine"
);

#[async_trait]
impl IOInterface for WebSocketInterface {
    type Sink = WebSocketSink;
    type Stream = WebSocketStream_;

    /// Script in a browser page cannot read the filesystem, so an accepted
    /// absolute path is a real escalation rather than a convenience. It keeps
    /// `PickFileRef` and `ByteContents`, which are both driven by a choice the
    /// user actually made.
    const CALLER_CAN_ALREADY_READ_LOCAL_FILES: bool = false;

    /// As the check it was given (local_owner).
    fn serves_only_its_user(&self) -> bool {
        self.owners.asks_the_system()
    }

    fn handshake_origin(sink: &Self::Sink) -> Option<&str> {
        sink.origin.as_deref()
    }

    /// The next connection whose handshake has COMPLETED.
    ///
    /// The handshake used to be awaited here, inline, before this function
    /// returned -- and the only caller is a serial
    /// `while let Some(..) = io.next_connection().await` loop. So one local
    /// process that opened a TCP connection to the agent and sent nothing
    /// parked the accept loop FOREVER: every later tab, reload or new account
    /// got a socket that never completed, and nothing appeared in the log,
    /// because no bytes ever reached `handle_request`. A suspended laptop's
    /// half-open TCP or a port scanner did it by accident; anything on the
    /// machine could do it on purpose, and the agent holds decrypted P2P
    /// plaintext.
    ///
    /// Two changes, and BOTH are needed. Spawning each handshake means a stalled
    /// one no longer blocks the others -- but without a bound, stalled sockets
    /// accumulate, so `HANDSHAKE_TIMEOUT` closes them. And a timeout alone would
    /// not have been enough either: with the handshake still inline, repeated
    /// connect-and-stall would occupy the loop continuously, one timeout at a
    /// time.
    ///
    /// The guards (handshake_guard.rs) run inside the handshake, so a refused page gets a 403
    /// and never becomes a connection.
    async fn next_connection(&mut self) -> Option<(Self::Sink, Self::Stream)> {
        if self.incoming.is_none() {
            let listener = self.listener.take()?;
            let origins = self.origins.clone();
            let hosts = self.hosts.clone();
            let listening = self.listening.clone();
            let owners = self.owners.clone();
            let telling = Arc::new(Semaphore::new(MOST_TOLD_AT_ONCE));
            let (tx, rx) = unbounded_channel();
            self.incoming = Some(rx);

            // The JoinHandle is dropped on purpose: the acceptor lives for the
            // life of the process, and a per-handshake task cleans itself up.
            drop(citadel_io::tokio::task::spawn(async move {
                loop {
                    let (stream, addr) = match listener.accept().await {
                        Ok(accepted) => accepted,
                        Err(err) => {
                            log::error!(target: "citadel", "Failed to accept TCP connection: {}", err);
                            continue;
                        }
                    };
                    log::debug!(target: "citadel", "New WebSocket connection from {}", addr);

                    let origins = origins.clone();
                    let hosts = hosts.clone();
                    let tx = tx.clone();
                    let listening = listening.clone();
                    let owners = owners.clone();
                    let telling = telling.clone();
                    drop(citadel_io::tokio::task::spawn(async move {
                        // The bridge's TLS handshake is inside the SAME timeout as the WebSocket
                        // upgrade: a peer that opens a socket and sends nothing is exactly the
                        // stall the timeout was added for.
                        let mut origin = None;
                        let upgrade = async {
                            // Whose connection it is, before a byte of it is read.
                            let agent = stream.local_addr().map_err(TungsteniteError::Io)?;
                            let asked = TcpCaller {
                                connection: Connection::new(Protocol::Tcp, addr, agent),
                                stream: &stream,
                            };
                            let verdict = owners.admit(asked).await;
                            // Held while a refused page is told why; without one it is dropped.
                            let _telling = match &verdict {
                                Err(_) if !TELL_A_REFUSED_PAGE => return Ok(None),
                                Err(_) => match telling.try_acquire() {
                                    Ok(permit) => Some(permit),
                                    Err(_) => return Ok(None),
                                },
                                Ok(()) => None,
                            };
                            let handshake = async {
                                let (transport, arrival) = arrive(stream, &listening)
                                    .await
                                    .map_err(TungsteniteError::Io)?;
                                accept_hdr_async(
                                    transport,
                                    handshake_check(&origins, &hosts, arrival, &mut origin),
                                )
                                .await
                            };
                            if verdict.is_ok() {
                                return handshake.await.map(Some);
                            }
                            // The refusal is in the log already; what becomes of telling it is not.
                            let told = citadel_io::tokio::time::timeout(TELLING_TIMEOUT, handshake);
                            if let Ok(Ok(mut socket)) = told.await {
                                // Only a page; anything else is dropped.
                                if origin.is_some() {
                                    let _ = socket.send(Message::Close(Some(turned_away()))).await;
                                }
                            }
                            Ok(None)
                        };
                        match citadel_io::tokio::time::timeout(HANDSHAKE_TIMEOUT, upgrade).await {
                            // Refused: told why, and never handed to the service.
                            Ok(Ok(None)) => {}
                            Ok(Ok(Some(ws_stream))) => {
                                let (sink, stream) = ws_stream.split();
                                let _ = tx.send((
                                    WebSocketSink {
                                        inner: sink,
                                        origin,
                                    },
                                    WebSocketStream_ { inner: stream },
                                ));
                            }
                            Ok(Err(err)) => {
                                log_handshake_failure(&err, addr);
                            }
                            Err(_elapsed) => {
                                log::warn!(
                                    target: "citadel",
                                    "WebSocket handshake from {} did not complete within {:?}; closing",
                                    addr,
                                    HANDSHAKE_TIMEOUT
                                );
                            }
                        }
                    }));
                }
            }));
        }

        self.incoming.as_mut()?.recv().await
    }
}

pub struct WebSocketSink {
    inner: futures_util::stream::SplitSink<WebSocketStream<AgentTransport>, Message>,
    /// The `Origin` this connection's handshake carried; `None` for a native client.
    origin: Option<String>,
}

impl Sink<InternalServicePayload> for WebSocketSink {
    type Error = std::io::Error;

    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.inner)
            .poll_ready(cx)
            .map_err(websocket_error_to_io_error)
    }

    fn start_send(
        mut self: Pin<&mut Self>,
        item: InternalServicePayload,
    ) -> Result<(), Self::Error> {
        let serialized = serde_json::to_string(&item)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
        let message = Message::Text(serialized);
        Pin::new(&mut self.inner)
            .start_send(message)
            .map_err(websocket_error_to_io_error)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.inner)
            .poll_flush(cx)
            .map_err(websocket_error_to_io_error)
    }

    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.inner)
            .poll_close(cx)
            .map_err(websocket_error_to_io_error)
    }
}

pub struct WebSocketStream_ {
    inner: futures_util::stream::SplitStream<WebSocketStream<AgentTransport>>,
}

impl Stream for WebSocketStream_ {
    type Item = std::io::Result<InternalServicePayload>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match futures::ready!(Pin::new(&mut self.inner).poll_next(cx)) {
            Some(Ok(Message::Text(data))) => {
                match serde_json::from_str::<InternalServicePayload>(&data) {
                    Ok(payload) => Poll::Ready(Some(Ok(payload))),
                    Err(e) => {
                        log::error!(target: "citadel", "Failed to deserialize WebSocket JSON message: {}", e);
                        Poll::Ready(Some(Err(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            e,
                        ))))
                    }
                }
            }
            Some(Ok(Message::Binary(data))) => {
                // Fallback: try to parse binary data as JSON string
                match std::str::from_utf8(&data) {
                    Ok(text) => match serde_json::from_str::<InternalServicePayload>(text) {
                        Ok(payload) => Poll::Ready(Some(Ok(payload))),
                        Err(e) => {
                            log::error!(target: "citadel", "Failed to deserialize WebSocket binary message as JSON: {}", e);
                            Poll::Ready(Some(Err(std::io::Error::new(
                                std::io::ErrorKind::InvalidData,
                                e,
                            ))))
                        }
                    },
                    Err(e) => {
                        log::error!(target: "citadel", "WebSocket binary message is not valid UTF-8: {}", e);
                        Poll::Ready(Some(Err(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            e,
                        ))))
                    }
                }
            }
            Some(Ok(Message::Close(_))) => {
                log::debug!(target: "citadel", "WebSocket connection closed");
                Poll::Ready(None)
            }
            Some(Ok(msg)) => {
                log::warn!(target: "citadel", "Unexpected WebSocket message type: {:?}", msg);
                // Skip non-text/binary messages and continue
                cx.waker().wake_by_ref();
                Poll::Pending
            }
            Some(Err(e)) => {
                log::error!(target: "citadel", "WebSocket error: {}", e);
                Poll::Ready(Some(Err(websocket_error_to_io_error(e))))
            }
            None => {
                log::debug!(target: "citadel", "WebSocket stream ended");
                Poll::Ready(None)
            }
        }
    }
}

fn websocket_error_to_io_error(err: TungsteniteError) -> std::io::Error {
    match err {
        TungsteniteError::Io(io_err) => io_err,
        other => std::io::Error::other(other),
    }
}

// WebSocket client for testing
pub struct WebSocketClient {
    ws_stream: WebSocketStream<TcpStream>,
}

impl WebSocketClient {
    pub async fn connect(addr: SocketAddr) -> Result<Self, Box<dyn std::error::Error>> {
        let stream = TcpStream::connect(addr).await?;
        let url = format!("ws://{}/", addr);
        let (ws_stream, _) = tokio_tungstenite::client_async(url, stream).await?;
        Ok(Self { ws_stream })
    }

    pub async fn send(
        &mut self,
        payload: InternalServicePayload,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let serialized = serde_json::to_string(&payload)?;
        let message = Message::Text(serialized);
        self.ws_stream.send(message).await?;
        Ok(())
    }

    pub async fn send_json_string(
        &mut self,
        json_string: String,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let message = Message::Text(json_string);
        self.ws_stream.send(message).await?;
        Ok(())
    }

    pub async fn receive(
        &mut self,
    ) -> Result<Option<InternalServicePayload>, Box<dyn std::error::Error>> {
        if let Some(message) = self.ws_stream.next().await {
            match message? {
                Message::Text(data) => {
                    let payload = serde_json::from_str::<InternalServicePayload>(&data)?;
                    Ok(Some(payload))
                }
                Message::Binary(data) => {
                    // Fallback: try to parse binary data as JSON string
                    let text = std::str::from_utf8(&data)?;
                    let payload = serde_json::from_str::<InternalServicePayload>(text)?;
                    Ok(Some(payload))
                }
                Message::Close(_) => Ok(None),
                _ => Ok(None), // Skip other message types
            }
        } else {
            Ok(None)
        }
    }

    pub async fn receive_json_string(
        &mut self,
    ) -> Result<Option<String>, Box<dyn std::error::Error>> {
        if let Some(message) = self.ws_stream.next().await {
            match message? {
                Message::Text(data) => Ok(Some(data)),
                Message::Binary(data) => {
                    let text = std::str::from_utf8(&data)?;
                    Ok(Some(text.to_string()))
                }
                Message::Close(_) => Ok(None),
                _ => Ok(None), // Skip other message types
            }
        } else {
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_internal_service_types::{
        InternalServiceRequest, InternalServiceResponse, SecBuffer,
    };
    use std::time::Duration;
    use uuid::Uuid;

    #[tokio::test]
    async fn test_websocket_interface() {
        let addr = "127.0.0.1:0".parse().unwrap();
        let mut interface = WebSocketInterface::new(
            addr,
            OriginPolicy::Any,
            OwnerCheck::same_user_in_tests().unwrap(),
        )
        .await
        .unwrap();
        let bound_addr = interface.local_addr().unwrap();

        // Spawn server task
        let server_task = tokio::spawn(async move {
            if let Some((mut sink, mut stream)) = interface.next_connection().await {
                // Echo received messages back
                while let Some(Ok(payload)) = stream.next().await {
                    log::info!(target: "citadel", "Server received: {:?}", payload);

                    // Echo back a response
                    let response = match payload {
                        InternalServicePayload::Request(InternalServiceRequest::Connect {
                            request_id,
                            ..
                        }) => InternalServicePayload::Response(
                            InternalServiceResponse::ConnectSuccess(
                                citadel_internal_service_types::ConnectSuccess {
                                    resume_valid_until_utc: None,
                                    resume_max_lifetime_s: None,
                                    cid: 12345,
                                    request_id: Some(request_id),
                                    identity: None,
                                },
                            ),
                        ),
                        _ => {
                            // Generic response for other requests
                            InternalServicePayload::Response(
                                InternalServiceResponse::ConnectSuccess(
                                    citadel_internal_service_types::ConnectSuccess {
                                        resume_valid_until_utc: None,
                                        resume_max_lifetime_s: None,
                                        cid: 12345,
                                        request_id: None,
                                        identity: None,
                                    },
                                ),
                            )
                        }
                    };

                    if let Err(e) = sink.send(response).await {
                        log::error!(target: "citadel", "Failed to send response: {}", e);
                        break;
                    }
                }
            }
        });

        // Give server time to start
        tokio::time::sleep(Duration::from_millis(100)).await;

        // Create client and connect
        let mut client = WebSocketClient::connect(bound_addr).await.unwrap();

        // Send a test message
        let request_id = Uuid::new_v4();
        let request = InternalServicePayload::Request(InternalServiceRequest::Connect {
            resume_lifetime_s: None,
            request_id,
            username: "test_user".to_string(),
            server_address: "bench.work.avarok.net".to_string(),
            password: Some(SecBuffer::from(b"password".to_vec())),
            security_key: false,
            recovery_phrase: None,
            connect_mode: citadel_internal_service_types::ConnectMode::Standard {
                force_login: false,
            },
            udp_mode: Default::default(),
            keep_alive_timeout: Some(Duration::from_secs(30)),
            session_security_settings:
                citadel_internal_service_test_common::default_session_security_settings(),
            server_password: None,
            admission_token: None,
        });

        client.send(request).await.unwrap();

        // Receive response
        let response = client.receive().await.unwrap();
        assert!(response.is_some());

        match response.unwrap() {
            InternalServicePayload::Response(InternalServiceResponse::ConnectSuccess(success)) => {
                assert_eq!(success.cid, 12345);
                assert_eq!(success.request_id, Some(request_id));
            }
            _ => panic!("Expected ConnectSuccess response"),
        }

        // Clean up
        server_task.abort();
    }

    #[tokio::test]
    async fn test_websocket_json_format() {
        let addr = "127.0.0.1:0".parse().unwrap();
        let mut interface = WebSocketInterface::new(
            addr,
            OriginPolicy::Any,
            OwnerCheck::same_user_in_tests().unwrap(),
        )
        .await
        .unwrap();
        let bound_addr = interface.local_addr().unwrap();

        // Spawn server task that echoes JSON
        let server_task = tokio::spawn(async move {
            if let Some((mut sink, mut stream)) = interface.next_connection().await {
                if let Some(Ok(payload)) = stream.next().await {
                    log::info!(target: "citadel", "Server received JSON payload: {:?}", payload);

                    // Send back a simple response
                    let response =
                        InternalServicePayload::Response(InternalServiceResponse::ConnectSuccess(
                            citadel_internal_service_types::ConnectSuccess {
                                resume_valid_until_utc: None,
                                resume_max_lifetime_s: None,
                                cid: 99999,
                                request_id: None,
                                identity: None,
                            },
                        ));

                    if let Err(e) = sink.send(response).await {
                        log::error!(target: "citadel", "Failed to send response: {}", e);
                    }
                }
            }
        });

        // Give server time to start
        tokio::time::sleep(Duration::from_millis(100)).await;

        // Create client and test JSON format
        let mut client = WebSocketClient::connect(bound_addr).await.unwrap();

        // Create a proper request payload and serialize it to JSON
        let request_payload = InternalServicePayload::Request(InternalServiceRequest::Connect {
            resume_lifetime_s: None,
            request_id: Uuid::parse_str("123e4567-e89b-12d3-a456-426614174000").unwrap(),
            username: "frontend_user".to_string(),
            server_address: "bench.work.avarok.net".to_string(),
            password: Some(SecBuffer::from(b"password".to_vec())),
            security_key: false,
            recovery_phrase: None,
            connect_mode: citadel_internal_service_types::ConnectMode::Standard {
                force_login: false,
            },
            udp_mode: Default::default(),
            keep_alive_timeout: Some(Duration::from_secs(30)),
            session_security_settings:
                citadel_internal_service_test_common::default_session_security_settings(),
            server_password: None,
            admission_token: None,
        });

        // Convert to JSON string to show what the frontend should send
        let json_payload = serde_json::to_string(&request_payload).unwrap();
        log::info!(target: "citadel", "Sending JSON payload: {}", json_payload);

        client.send_json_string(json_payload).await.unwrap();

        // Receive response as JSON string
        let response_json = client.receive_json_string().await.unwrap();
        assert!(response_json.is_some());

        let json_str = response_json.unwrap();
        log::info!(target: "citadel", "Received JSON response: {}", json_str);

        // Verify it's valid JSON and contains expected fields
        assert!(json_str.contains("\"Response\""));
        assert!(json_str.contains("\"ConnectSuccess\""));
        assert!(json_str.contains("\"cid\":99999"));

        // Also verify we can parse it back
        let parsed_response: InternalServicePayload = serde_json::from_str(&json_str).unwrap();
        match parsed_response {
            InternalServicePayload::Response(InternalServiceResponse::ConnectSuccess(success)) => {
                assert_eq!(success.cid, 99999);
            }
            _ => panic!("Expected ConnectSuccess response"),
        }

        // Clean up
        server_task.abort();
    }

    #[tokio::test]
    async fn test_websocket_multiple_messages() {
        let addr = "127.0.0.1:0".parse().unwrap();
        let mut interface = WebSocketInterface::new(
            addr,
            OriginPolicy::Any,
            OwnerCheck::same_user_in_tests().unwrap(),
        )
        .await
        .unwrap();
        let bound_addr = interface.local_addr().unwrap();

        // Spawn server task that handles multiple messages
        let server_task = tokio::spawn(async move {
            if let Some((mut sink, mut stream)) = interface.next_connection().await {
                let mut message_count = 0;

                while let Some(Ok(payload)) = stream.next().await {
                    message_count += 1;
                    log::info!(target: "citadel", "Server received message {}: {:?}", message_count, payload);

                    // Send back a response with the message count
                    let response =
                        InternalServicePayload::Response(InternalServiceResponse::ConnectSuccess(
                            citadel_internal_service_types::ConnectSuccess {
                                resume_valid_until_utc: None,
                                resume_max_lifetime_s: None,
                                cid: message_count,
                                request_id: None,
                                identity: None,
                            },
                        ));

                    if let Err(e) = sink.send(response).await {
                        log::error!(target: "citadel", "Failed to send response: {}", e);
                        break;
                    }

                    // Stop after 3 messages
                    if message_count >= 3 {
                        break;
                    }
                }
            }
        });

        // Give server time to start
        tokio::time::sleep(Duration::from_millis(100)).await;

        // Create client and send multiple messages
        let mut client = WebSocketClient::connect(bound_addr).await.unwrap();

        for i in 1..=3 {
            let request = InternalServicePayload::Request(InternalServiceRequest::Connect {
                resume_lifetime_s: None,
                request_id: Uuid::new_v4(),
                username: format!("test_user_{}", i),
                server_address: "bench.work.avarok.net".to_string(),
                password: Some(SecBuffer::from(b"password".to_vec())),
                security_key: false,
                recovery_phrase: None,
                connect_mode: citadel_internal_service_types::ConnectMode::Standard {
                    force_login: false,
                },
                udp_mode: Default::default(),
                keep_alive_timeout: Some(Duration::from_secs(30)),
                session_security_settings:
                    citadel_internal_service_test_common::default_session_security_settings(),
                server_password: None,
                admission_token: None,
            });

            client.send(request).await.unwrap();

            // Receive response
            let response = client.receive().await.unwrap();
            assert!(response.is_some());

            match response.unwrap() {
                InternalServicePayload::Response(InternalServiceResponse::ConnectSuccess(
                    success,
                )) => {
                    assert_eq!(success.cid, i);
                }
                _ => panic!("Expected ConnectSuccess response"),
            }
        }

        // Clean up
        server_task.abort();
    }

    #[tokio::test]
    async fn test_websocket_connection_close() {
        let addr = "127.0.0.1:0".parse().unwrap();
        let mut interface = WebSocketInterface::new(
            addr,
            OriginPolicy::Any,
            OwnerCheck::same_user_in_tests().unwrap(),
        )
        .await
        .unwrap();
        let bound_addr = interface.local_addr().unwrap();

        // Spawn server task
        let server_task = tokio::spawn(async move {
            if let Some((mut sink, mut stream)) = interface.next_connection().await {
                // Wait for one message then close
                if let Some(Ok(_payload)) = stream.next().await {
                    log::info!(target: "citadel", "Server received message, closing connection");
                    let _ = sink.close().await;
                }
            }
        });

        // Give server time to start
        tokio::time::sleep(Duration::from_millis(100)).await;

        // Create client and send a message
        let mut client = WebSocketClient::connect(bound_addr).await.unwrap();

        let request = InternalServicePayload::Request(InternalServiceRequest::Connect {
            resume_lifetime_s: None,
            request_id: Uuid::new_v4(),
            username: "test_user".to_string(),
            server_address: "bench.work.avarok.net".to_string(),
            password: Some(SecBuffer::from(b"password".to_vec())),
            security_key: false,
            recovery_phrase: None,
            connect_mode: citadel_internal_service_types::ConnectMode::Standard {
                force_login: false,
            },
            udp_mode: Default::default(),
            keep_alive_timeout: Some(Duration::from_secs(30)),
            session_security_settings:
                citadel_internal_service_test_common::default_session_security_settings(),
            server_password: None,
            admission_token: None,
        });

        client.send(request).await.unwrap();

        // The connection should be closed by the server
        let response = client.receive().await.unwrap();
        assert!(response.is_none(), "Expected connection to be closed");

        // Clean up
        server_task.abort();
    }

    /// The unit tests in `origin_policy` prove the DECISION. These prove the
    /// decision is WIRED to the handshake — a policy nothing consults is the
    /// classic control that operates on nothing.
    ///
    /// Both use a real TCP handshake against a real listener, because that is
    /// the only place `Origin` exists.
    /// A socket that connects and says nothing must not stop anyone else.
    ///
    /// The handshake used to be awaited inline inside `next_connection`, whose
    /// only caller is a serial `while let` loop. So one local process that
    /// opened a TCP connection to the agent and sent no bytes parked the accept
    /// loop FOREVER -- every later tab, reload or new account got a socket that
    /// never completed, with nothing in the log, because no bytes reached
    /// `handle_request`. Any process on the machine could do it, deliberately or
    /// by accident, and the agent holds decrypted P2P plaintext.
    ///
    /// This test stalls first and connects second, which is the order that
    /// mattered: with the old code the second connection could never be
    /// accepted, so the test hangs until its timeout rather than failing on an
    /// assertion.
    #[tokio::test]
    async fn a_silent_socket_does_not_block_the_next_connection() {
        use citadel_io::tokio::net::TcpStream as RawStream;

        let mut interface = WebSocketInterface::new(
            "127.0.0.1:0".parse().unwrap(),
            OriginPolicy::Any,
            OwnerCheck::same_user_in_tests().unwrap(),
        )
        .await
        .expect("bind");
        let addr = interface.local_addr().expect("addr");

        // The attacker: connect, send nothing, hold it open for the whole test.
        let _silent = RawStream::connect(addr).await.expect("silent connect");

        // A real client, arriving after it.
        let client = tokio::spawn(async move {
            tokio_tungstenite::connect_async(format!("ws://{addr}"))
                .await
                .map(|_| ())
        });

        let accepted = tokio::time::timeout(Duration::from_secs(5), interface.next_connection())
            .await
            .expect(
                "a silent socket blocked the accept loop -- the handshake is being awaited inline \
                 again, and one connection that sends nothing denies the agent to everyone",
            );

        assert!(
            accepted.is_some(),
            "the real client's handshake completed but no connection was handed to the caller"
        );
        let _ = tokio::time::timeout(Duration::from_secs(5), client).await;
    }

    /// And the stalled one is eventually closed rather than accumulating.
    ///
    /// Spawning alone would leave a stalled socket resident for the life of the
    /// process, so enough of them would still exhaust the agent. The bound is
    /// what makes spawning safe; this pins that the bound exists and is not
    /// something absurd.
    #[test]
    fn the_handshake_is_bounded() {
        assert!(
            HANDSHAKE_TIMEOUT <= Duration::from_secs(30),
            "a handshake bound this loose is not a bound: {HANDSHAKE_TIMEOUT:?}"
        );
        assert!(
            HANDSHAKE_TIMEOUT >= Duration::from_secs(1),
            "a browser on a loaded machine needs more than {HANDSHAKE_TIMEOUT:?}"
        );
    }

    mod origin_enforcement {
        use super::*;
        use tokio_tungstenite::tungstenite::client::IntoClientRequest;

        async fn listener_allowing(spec: &str) -> (WebSocketInterface, SocketAddr) {
            let addr: SocketAddr = "127.0.0.1:0".parse().unwrap();
            let interface = WebSocketInterface::new(
                addr,
                OriginPolicy::parse(spec).unwrap(),
                OwnerCheck::same_user_in_tests().unwrap(),
            )
            .await
            .unwrap();
            let bound = interface.local_addr().unwrap();
            (interface, bound)
        }

        /// Connect with an explicit `Origin`, returning whether the handshake
        /// completed. Nothing else about the connection is asserted: what is
        /// under test is admission.
        async fn handshake_with_origin(bound: SocketAddr, origin: &str) -> bool {
            let mut request = format!("ws://{bound}").into_client_request().unwrap();
            request
                .headers_mut()
                .insert("Origin", origin.parse().unwrap());
            tokio_tungstenite::connect_async(request).await.is_ok()
        }

        #[tokio::test]
        async fn a_listed_origin_completes_the_handshake() {
            let (mut interface, bound) = listener_allowing("http://localhost:5291").await;
            let server = tokio::spawn(async move { interface.next_connection().await.is_some() });
            tokio::time::sleep(Duration::from_millis(100)).await;

            assert!(
                handshake_with_origin(bound, "http://localhost:5291").await,
                "the configured origin was refused"
            );
            assert!(
                tokio::time::timeout(Duration::from_secs(5), server)
                    .await
                    .expect("the accept loop should have yielded a connection")
                    .unwrap(),
                "the handshake succeeded but no connection reached the service"
            );
        }

        /// A page the user merely visited. Before the check, this handshake
        /// completed and the page could then call `GetSessions`.
        #[tokio::test]
        async fn an_unlisted_origin_is_refused_at_the_handshake() {
            let (mut interface, bound) = listener_allowing("http://localhost:5291").await;
            // The accept loop `continue`s past a failed handshake, so it must
            // still be pending afterwards — proving the refusal happened before
            // any connection was produced, not after.
            let server = tokio::spawn(async move { interface.next_connection().await.is_some() });
            tokio::time::sleep(Duration::from_millis(100)).await;

            assert!(
                !handshake_with_origin(bound, "https://evil.example").await,
                "a hostile origin completed the handshake"
            );
            assert!(
                tokio::time::timeout(Duration::from_millis(500), server)
                    .await
                    .is_err(),
                "the refused handshake still produced a connection"
            );
        }
    }
}

#[cfg(test)]
#[path = "websockets_guard_tests.rs"]
mod guard_tests;
#[cfg(test)]
#[path = "native_path_tests.rs"]
mod native_path_tests;
#[cfg(test)]
#[path = "websockets_origin_record_tests.rs"]
mod origin_record_tests;
#[cfg(test)]
#[path = "websockets_unknown_request_tests.rs"]
mod unknown_request_tests;

#[cfg(test)]
#[path = "owner_refusal_tests.rs"]
pub(super) mod owner_refusal_tests;
