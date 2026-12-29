use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use citadel_internal_service_connector::connector::InternalServiceConnector;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, InternalServiceResponse, MediaDelivery,
};

use async_trait::async_trait;
use citadel_io::tokio::sync::{RwLock, mpsc};
use futures::{Sink, Stream};
// use send_wrapper::SendWrapper;  // Not needed with channel-based approach
// use futures_util::{SinkExt as FuturesSinkExt, StreamExt as FuturesStreamExt};
use once_cell::sync::{Lazy, OnceCell};
use std::sync::atomic::{AtomicU64, Ordering};

mod app_signature;
mod connection_lifecycle;
use connection_lifecycle::{refuse_init, teardown_before_connect};
use std::sync::RwLock as StdRwLock;
use wasm_bindgen::prelude::*;

// WASM exports and logging setup - defined early for use in functions below
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn log(s: &str);

    // Custom debug log function that will be provided by JavaScript
    // This will use the formatForDebug function on the JS side
    #[wasm_bindgen(js_name = wasmDebugLog)]
    fn debug_log(s: &str);

    // Callback to notify JavaScript when WebSocket connection dies
    // This allows the UI to show a retry modal
    #[wasm_bindgen(js_name = onWasmWebSocketDisconnected)]
    fn on_websocket_disconnected(reason: &str);
}

// For debugging objects that need formatting
// Allow unused - kept for debugging purposes, can be enabled by uncommenting calls
#[allow(unused_macros)]
macro_rules! debug_log {
    ($($t:tt)*) => (debug_log(&format_args!($($t)*).to_string()))
}

// For simple console logs that don't need formatting
macro_rules! console_log {
    ($($t:tt)*) => (log(&format_args!($($t)*).to_string()))
}

mod carrier;
use carrier::{AgentFramePort, Carrier};

// Native BigInt serialization using serde-wasm-bindgen
// u64 values are converted to JavaScript BigInt to avoid overflow
fn serialize_response(response: &InternalServiceResponse) -> Result<JsValue, JsValue> {
    use serde::Serialize;

    // DEBUG: Log ListRegisteredPeersResponse before serialization to trace HashMap data loss
    if let InternalServiceResponse::ListRegisteredPeersResponse(resp) = response {
        console_log!(
            "[WASM-DEBUG] ListRegisteredPeersResponse BEFORE serialization: cid={}, peers.len()={}, peer_cids={:?}",
            resp.cid,
            resp.peers.len(),
            resp.peers.keys().collect::<Vec<_>>()
        );
    }

    let serializer =
        serde_wasm_bindgen::Serializer::new().serialize_large_number_types_as_bigints(true);
    response
        .serialize(&serializer)
        .map_err(|e| JsValue::from_str(&format!("Serialization error: {}", e)))
}

// Native BigInt deserialization using serde-wasm-bindgen
// JavaScript BigInt values are automatically converted to u64
fn deserialize_request(message: JsValue) -> Result<InternalServiceRequest, JsValue> {
    serde_wasm_bindgen::from_value(message)
        .map_err(|e| JsValue::from_str(&format!("Deserialization error: {}", e)))
}
// use std::time::Duration;

// Error types
#[derive(thiserror::Error, Debug)]
pub enum WasmClientError {
    #[error("WebSocket error: {0}")]
    WebSocket(String),
    #[error("Serialization error: {0}")]
    Serialization(String),
    #[error("Connection not initialized")]
    NotInitialized,
    #[error("Connection error: {0}")]
    Connection(String),
    #[error("Channel error: {0}")]
    Channel(String),
}

// Channel-based WebSocket wrapper that implements the required Sink/Stream traits
pub struct WasmWebSocketSink {
    tx: mpsc::UnboundedSender<InternalServicePayload>,
}

pub struct WasmWebSocketStream {
    rx: mpsc::UnboundedReceiver<std::io::Result<InternalServicePayload>>,
}

impl Sink<InternalServicePayload> for WasmWebSocketSink {
    type Error = std::io::Error;

    fn poll_ready(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn start_send(self: Pin<&mut Self>, item: InternalServicePayload) -> Result<(), Self::Error> {
        self.tx
            .send(item)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::BrokenPipe, e))
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

impl Stream for WasmWebSocketStream {
    type Item = std::io::Result<InternalServicePayload>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx)
    }
}

// Helper traits for Unpin
impl Unpin for WasmWebSocketSink {}
impl Unpin for WasmWebSocketStream {}

// Channel-based IO implementation for WASM
pub struct WasmWebSocketIO {
    sink_tx: Option<mpsc::UnboundedSender<InternalServicePayload>>,
    stream_rx: Option<mpsc::UnboundedReceiver<std::io::Result<InternalServicePayload>>>,
}

impl WasmWebSocketIO {
    pub fn new(
        sink_tx: mpsc::UnboundedSender<InternalServicePayload>,
        stream_rx: mpsc::UnboundedReceiver<std::io::Result<InternalServicePayload>>,
    ) -> Self {
        Self {
            sink_tx: Some(sink_tx),
            stream_rx: Some(stream_rx),
        }
    }
}

#[async_trait]
impl IOInterface for WasmWebSocketIO {
    type Sink = WasmWebSocketSink;
    type Stream = WasmWebSocketStream;

    /// This runs INSIDE a browser tab, which has no filesystem access at all.
    /// The value is what it is for every browser-reachable interface; it does
    /// not gate anything here today, because this crate is the client rather
    /// than the agent, but answering it any other way would be false.
    const CALLER_CAN_ALREADY_READ_LOCAL_FILES: bool = false;

    /// The client side of the socket: it serves nobody.
    fn serves_only_its_user(&self) -> bool {
        false
    }

    /// The client side of the socket: it accepts no handshakes, so it saw no `Origin`.
    fn handshake_origin(_sink: &Self::Sink) -> Option<&str> {
        None
    }

    async fn next_connection(&mut self) -> Option<(Self::Sink, Self::Stream)> {
        if let (Some(sink_tx), Some(stream_rx)) = (self.sink_tx.take(), self.stream_rx.take()) {
            let sink = WasmWebSocketSink { tx: sink_tx };
            let stream = WasmWebSocketStream { rx: stream_rx };
            Some((sink, stream))
        } else {
            console_log!("Already called next_connection");
            None
        }
    }
}

// Global state management
static WORKSPACE_STATE: OnceCell<Arc<RwLock<Option<WorkspaceState>>>> = OnceCell::new();
/// The WebSocket sink, replaced on every (re)connect.
///
/// Was a `OnceCell`, which made reconnection impossible AND destructive:
/// `restart()` calls `close_connection()` first and then re-runs the connect
/// path, where `OnceCell::set` returns `Err` because the cell was already
/// populated by the original `init()`. So every restart tore down a working
/// client and then failed with "Failed to store sink channel", leaving nothing
/// running — and every subsequent attempt failed the same way. The recovery
/// path in InternalServiceWasmClient therefore could never succeed; it retried
/// until it gave up.
///
/// A re-settable holder is the whole fix: connect writes, teardown clears.
/// Which connection is the live one.
///
/// Bumped by `close_connection`, so a communication task that ends because we
/// tore its connection down can tell that it is no longer current and stay
/// quiet. See `connection_lifecycle::should_report_death`.
static CONNECTION_GENERATION: AtomicU64 = AtomicU64::new(0);

static SINK_CHANNEL: Lazy<StdRwLock<Option<mpsc::UnboundedSender<InternalServicePayload>>>> =
    Lazy::new(|| StdRwLock::new(None));

/// The current sink, if a connection is up.
fn sink_channel() -> Option<mpsc::UnboundedSender<InternalServicePayload>> {
    SINK_CHANNEL.read().ok().and_then(|guard| guard.clone())
}

struct WorkspaceState {
    stream: Option<citadel_io::tokio::sync::mpsc::UnboundedReceiver<InternalServiceResponse>>,
    // Messages rescued from a stream that was replaced while `next_message` had
    // it checked out. Without this they were dropped with the receiver.
    pending: std::collections::VecDeque<InternalServiceResponse>,
    // On drop, this will kill the background task automatically (RAII pattern)
    #[allow(dead_code)]
    shutdown_tx: citadel_io::tokio::sync::oneshot::Sender<()>,
}

// Initialize the global state
fn get_workspace_state() -> &'static Arc<RwLock<Option<WorkspaceState>>> {
    WORKSPACE_STATE.get_or_init(|| Arc::new(RwLock::new(None)))
}

// Remove duplicate - already defined above

#[wasm_bindgen(start)]
pub fn main() {
    // Set up a custom panic hook that:
    // 1. Logs the panic to the console (via console_error_panic_hook)
    // 2. Notifies JavaScript so the UI can show a retry modal
    std::panic::set_hook(Box::new(|panic_info| {
        // First, use the standard console error panic hook for logging
        console_error_panic_hook::hook(panic_info);

        // Then notify JavaScript about the panic so UI can show retry modal
        let panic_message = if let Some(s) = panic_info.payload().downcast_ref::<&str>() {
            format!("WASM panic: {}", s)
        } else if let Some(s) = panic_info.payload().downcast_ref::<String>() {
            format!("WASM panic: {}", s)
        } else {
            "WASM panic: Unknown error".to_string()
        };

        // Add location info if available
        let message = if let Some(location) = panic_info.location() {
            format!(
                "{} at {}:{}",
                panic_message,
                location.file(),
                location.line()
            )
        } else {
            panic_message
        };

        console_log!("[WASM] Panic detected, notifying JavaScript: {}", message);
        on_websocket_disconnected(&message);
    }));
}

#[wasm_bindgen]
pub async fn init(ws_url: String) -> Result<(), JsValue> {
    init_inner(Carrier::WebSocket(ws_url), false).await
}

// Should only be called when manually triggered by the UI "Retry Now" button
#[wasm_bindgen]
pub async fn restart(ws_url: String) -> Result<(), JsValue> {
    init_inner(Carrier::WebSocket(ws_url), true).await
}

/// As `init`, over a port the page hands in rather than a socket this client opens: how the
/// in-page agent's Worker is reached (typescript-client `WorkerAgentTransport`).
#[wasm_bindgen]
pub async fn init_with_port(port: AgentFramePort) -> Result<(), JsValue> {
    init_inner(Carrier::Port(port), false).await
}

/// As `restart`, over a port.
#[wasm_bindgen]
pub async fn restart_with_port(port: AgentFramePort) -> Result<(), JsValue> {
    init_inner(Carrier::Port(port), true).await
}

async fn init_inner(carrier: Carrier, restart: bool) -> Result<(), JsValue> {
    let initialized = is_initialized();

    if refuse_init(restart, initialized) {
        return Err(JsValue::from_str(
            "Already initialized. If required, call restart() instead followed by claiming any orphaned connections.",
        ));
    }

    if teardown_before_connect(restart, initialized) {
        console_log!("Restarting WASM client with {}", carrier.describe());
        close_connection().await?;
    } else if restart {
        // A restart with nothing to tear down. This used to be rejected with
        // "Not initialized. Call init() first." -- and because the teardown
        // above happens BEFORE the connect, a restart whose connect failed left
        // exactly this state. The UI's "Retry Now" button calls only restart(),
        // so one failed retry disabled retrying for the life of the page.
        console_log!("Restarting WASM client with no live connection to replace");
    } else {
        // Initialize the Rust log crate to route to browser console
        // This makes log::info!, log::warn!, etc. visible in DevTools
        console_log::init_with_level(log::Level::Info).ok();
        console_log!("Initializing WASM client with {}", carrier.describe());
    }

    // Captured AFTER any teardown, so this task is stamped with the generation
    // it actually belongs to.
    let connection_generation = CONNECTION_GENERATION.load(Ordering::SeqCst);

    // Create channels for WebSocket communication
    let (sink_tx, sink_rx) = mpsc::unbounded_channel::<InternalServicePayload>();
    let (shutdown_tx, shutdown_rx) = citadel_io::tokio::sync::oneshot::channel::<()>();
    let (stream_tx, stream_rx) =
        mpsc::unbounded_channel::<std::io::Result<InternalServicePayload>>();

    // Store the sink channel globally for direct message sending
    // Replace, not set-once: a restart must be able to install a new sink.
    match SINK_CHANNEL.write() {
        Ok(mut guard) => *guard = Some(sink_tx.clone()),
        Err(_) => return Err(JsValue::from_str("Sink channel lock poisoned")),
    }

    carrier::open(
        carrier,
        carrier::Pump {
            sink_rx,
            stream_tx,
            shutdown_rx,
            generation: connection_generation,
        },
    )
    .await?;

    // Create IO implementation with channels
    let io_implementation = WasmWebSocketIO::new(sink_tx, stream_rx);

    let connector = InternalServiceConnector::from_io(io_implementation)
        .await
        .ok_or_else(|| JsValue::from_str("Failed to create connector"))?;

    let stream = forward_responses(connector);

    let state = WorkspaceState {
        stream: Some(stream),
        pending: std::collections::VecDeque::new(),
        shutdown_tx,
    };

    let workspace_state = get_workspace_state();
    let mut guard = workspace_state.write().await;
    *guard = Some(state);

    console_log!("WASM client initialized successfully");
    Ok(())
}

/// Every response the agent sends, in order, on a channel `next_message` reads.
///
/// The agent hosts each account's ILM, so what arrives here is already what the
/// page acts on: nothing is decoded or acknowledged in the browser. The pump ends
/// when the socket's stream ends or when the state holding the receiver is dropped.
fn forward_responses(
    connector: InternalServiceConnector<WasmWebSocketIO>,
) -> citadel_io::tokio::sync::mpsc::UnboundedReceiver<InternalServiceResponse> {
    use futures::StreamExt;
    let (tx, rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let mut stream = connector.stream;
    wasm_bindgen_futures::spawn_local(async move {
        while let Some(response) = stream.next().await {
            if tx.send(response).is_err() {
                return;
            }
        }
    });
    rx
}

/// Return the message stream to the shared workspace state after a
/// `next_message` read so the next call can reuse it.
///
/// `next_message` takes the stream out and releases the `RwLock` across
/// `recv().await`, so by the time we get here the workspace may have been torn
/// down (`close_connection` sets the state to `None`) or replaced (`restart`
/// installs a fresh state with its own stream) in response to a dropped
/// WebSocket. In either case our stream is obsolete and is simply dropped: we
/// only restore it when the slot is still present and empty. The previous code
/// `.expect("Workspace stream corrupted")`-ed on the `None` case, turning an
/// ordinary connection drop into a Rust panic (`RuntimeError: unreachable`) in
/// the WASM client.
/// Move everything still queued in `stream` onto `sink`, returning how many were
/// moved.
///
/// This exists as its own function because the alternative - letting the
/// receiver fall out of scope - is silent and lossy: a dropped tokio
/// `UnboundedReceiver` takes every message still queued in it, with no error and
/// no log. Order is preserved, so rescued messages stay ahead of traffic that
/// arrives after them.
fn drain_queued<T>(
    stream: &mut citadel_io::tokio::sync::mpsc::UnboundedReceiver<T>,
    sink: &mut std::collections::VecDeque<T>,
) -> usize {
    let mut moved = 0usize;
    while let Ok(msg) = stream.try_recv() {
        sink.push_back(msg);
        moved += 1;
    }
    moved
}

async fn restore_message_stream(
    mut stream: citadel_io::tokio::sync::mpsc::UnboundedReceiver<InternalServiceResponse>,
) {
    let mut guard = get_workspace_state().write().await;
    let Some(state) = guard.as_mut() else {
        // Workspace was torn down (`close_connection`) while we awaited the
        // message; our stream is obsolete. There is nowhere left to put its
        // contents, but say so rather than letting them vanish silently - these
        // are messages ILM already reported as delivered.
        let mut discarded = std::collections::VecDeque::new();
        let lost = drain_queued(&mut stream, &mut discarded);
        if lost > 0 {
            // Tagged ILM, not WASM. These lines describe the fate of messages
            // ILM has already reported as delivered, and the integration
            // harness captures console output by keyword — the list is
            // ['P2P', 'error', 'Error', 'ILM'], so a '[WASM]' prefix was
            // dropped before it reached any log. The diagnostic existed, ran,
            // and could never be read, which is why the reconnect loss stayed
            // unfalsifiable across several CI runs.
            console_log!(
                "[ILM-RESCUE] workspace torn down while {} delivered message(s) were still queued",
                lost
            );
        }
        return;
    };

    if state.stream.is_none() {
        state.stream.replace(stream);
        return;
    }

    // A newer stream replaced ours - `restart` installing a fresh state while we
    // awaited. Letting our receiver fall out of scope here discarded EVERY
    // message still queued in it, which is the reconnect message loss: ILM
    // reports the message delivered (it did send into the channel) and the
    // client never sees it, with no drop logged anywhere because it never
    // reached JS. Rescue them instead.
    let rescued = drain_queued(&mut stream, &mut state.pending);
    if rescued > 0 {
        console_log!(
            "[ILM-RESCUE] rescued {} queued message(s) from a replaced stream",
            rescued
        );
    }
}

#[wasm_bindgen]
pub async fn next_message() -> Result<JsValue, JsValue> {
    let workspace_state = get_workspace_state();
    let mut guard = workspace_state.write().await;

    // Take the stream so that direct sends
    // are not blocked while listening
    if let Some(state) = guard.as_mut() {
        // Rescued messages go out before anything new is awaited, so a reconnect
        // cannot leave them stranded behind later traffic.
        if let Some(response) = state.pending.pop_front() {
            return serialize_response(&response);
        }
        if let Some(mut stream) = state.stream.take() {
            drop(guard); // drop the guard to unblock
            if let Some(response) = stream.recv().await {
                // Convert to JsValue with custom BigInt handling for large CIDs
                restore_message_stream(stream).await;
                serialize_response(&response)
            } else {
                restore_message_stream(stream).await;
                Err(JsValue::from_str("Stream closed"))
            }
        } else {
            Err(JsValue::from_str(
                "next_message is already being called by another process",
            ))
        }
    } else {
        Err(JsValue::from_str("Workspace not initialized"))
    }
}

/// Send one encoded media frame to a peer.
///
/// A dedicated binding rather than send_direct_to_internal_service, purely for
/// the hot path: frames arrive 30-60 times a second per track, and routing each
/// through a JsValue and serde-wasm-bindgen would deserialize a whole request
/// object — payload included — per frame. This takes the bytes directly and
/// builds the request in Rust.
///
/// `repeat` says the page handles `MediaFramesDroppedNotification` and `MediaRateNotification`, and whether this peer's link
/// loses datagrams, so that audio is to be sent twice.
///
/// Fire-and-forget by design. There is no ack to wait for; a frame that cannot
/// be queued is a frame worth dropping, because by the time a retry arrived it
/// would be too late to play.
// Flat on purpose: a struct would cross from JS as a JsValue to deserialize per frame.
#[allow(clippy::too_many_arguments)]
#[wasm_bindgen]
pub fn send_media_frame(
    local_cid_str: String,
    peer_cid_str: String,
    track: u8,
    kind: u8,
    timestamp: u32,
    flags: u8,
    payload: Vec<u8>,
    repeat: Option<bool>,
) -> Result<(), JsValue> {
    let local_cid: u64 = local_cid_str
        .parse()
        .map_err(|e| JsValue::from_str(&format!("Invalid local CID format: {}", e)))?;
    let peer_cid: u64 = peer_cid_str
        .parse()
        .map_err(|e| JsValue::from_str(&format!("Invalid peer CID format: {}", e)))?;

    let request = InternalServiceRequest::MediaSend {
        request_id: uuid::Uuid::new_v4(),
        cid: local_cid,
        peer_cid,
        track,
        kind,
        timestamp,
        flags,
        payload,
        delivery: repeat.map(|repeat| MediaDelivery {
            repeat,
            takes_rate: true,
        }),
    };

    let Some(sink_tx) = sink_channel() else {
        return Err(JsValue::from_str("Client not properly initialized"));
    };

    sink_tx
        .send(InternalServicePayload::Request(request))
        .map_err(|e| JsValue::from_str(&format!("Failed to send media frame: {}", e)))
}

#[wasm_bindgen]
pub async fn send_direct_to_internal_service(message: JsValue) -> Result<(), JsValue> {
    // Note: Verbose logging removed to reduce console noise
    // Enable debug_log!() calls below for troubleshooting

    let request: InternalServiceRequest = deserialize_request(message)?;
    // debug_log!("Deserialized request: {:?}", request);

    // Use direct WebSocket channel instead of bypasser to avoid workspace lock
    if let Some(sink_tx) = sink_channel() {
        let payload = InternalServicePayload::Request(request);
        match sink_tx.send(payload) {
            Ok(()) => {
                // Success - no log needed to reduce noise
                Ok(())
            }
            Err(e) => {
                console_log!("Failed to send message to WebSocket channel: {:?}", e);
                Err(JsValue::from_str(&format!("Failed to send message: {}", e)))
            }
        }
    } else {
        console_log!("Sink channel not available - client not initialized");
        Err(JsValue::from_str("Client not properly initialized"))
    }
}

#[wasm_bindgen]
pub async fn close_connection() -> Result<(), JsValue> {
    console_log!("Closing WASM client connection");

    // Before anything is dropped: the communication task ends as a CONSEQUENCE
    // of this teardown, and it checks this counter to decide whether its ending
    // is worth reporting. Bumping first means it can never observe the old
    // value after we have begun tearing down.
    CONNECTION_GENERATION.fetch_add(1, Ordering::SeqCst);

    // Drop the sink first, so a subsequent connect installs a fresh one rather
    // than failing against a stale handle. Without this, reconnection was dead.
    if let Ok(mut guard) = SINK_CHANNEL.write() {
        *guard = None;
    }

    let workspace_state = get_workspace_state();
    let mut guard = workspace_state.write().await;

    if let Some(mut state) = guard.take() {
        // Count what teardown is about to destroy, and say so.
        //
        // Dropping WorkspaceState drops the receiver AND `pending` — every
        // message ILM has already reported as delivered but that JavaScript has
        // not yet taken. Nothing logged that, and the [ILM-RESCUE] probe does
        // NOT cover it: that only runs when a `next_message` call had the
        // stream checked out at the moment it was replaced. During recovery the
        // loop is usually parked in backoff with the stream sitting in the
        // state, so this teardown is the common case and was entirely silent.
        //
        // Zero rescues therefore never meant zero loss, which is exactly the
        // wrong conclusion to invite from a diagnostic.
        let mut discarded = std::collections::VecDeque::new();
        let queued = state
            .stream
            .as_mut()
            .map(|stream| drain_queued(stream, &mut discarded))
            .unwrap_or(0);
        let already_pending = state.pending.len();
        if queued > 0 || already_pending > 0 {
            // ILM-prefixed so the integration harness's keyword filter keeps it.
            console_log!(
                "[ILM-TEARDOWN] closing with {} queued and {} pending message(s) still undelivered",
                queued,
                already_pending
            );
        }

        // Everything else is released when the state is dropped.
        console_log!("[ILM-TEARDOWN] WASM client connection closed");
        Ok(())
    } else {
        Err(JsValue::from_str("Workspace not initialized"))
    }
}

// Utility functions for TypeScript integration
#[wasm_bindgen]
pub fn get_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// The identity of the wire types this client was built from. The page compares
/// it with the agent's greeting (`types_hash`) and says when they are out of step.
#[wasm_bindgen]
pub fn types_hash() -> String {
    citadel_internal_service_types::TYPES_HASH.to_string()
}

#[wasm_bindgen]
pub fn is_initialized() -> bool {
    let workspace_state = get_workspace_state();
    // Use try_read to avoid blocking
    if let Ok(guard) = workspace_state.try_read() {
        guard.is_some()
    } else {
        false
    }
}

#[cfg(test)]
mod drain_queued_tests {
    use super::drain_queued;
    use std::collections::VecDeque;

    #[test]
    fn moves_every_queued_message_in_order() {
        // The regression: these are messages ILM has already reported as
        // delivered. Dropping the receiver loses them with no error anywhere.
        let (tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        for i in 0..3 {
            tx.send(i).unwrap();
        }
        let mut sink = VecDeque::new();
        assert_eq!(drain_queued(&mut rx, &mut sink), 3);
        // Order matters: rescued messages are replayed before newer traffic, so
        // reversing them here would reorder a conversation on every reconnect.
        assert_eq!(sink.into_iter().collect::<Vec<_>>(), vec![0, 1, 2]);
    }

    #[test]
    fn appends_rather_than_replacing_what_the_sink_already_holds() {
        // The sink is the live pending queue, which may already hold messages
        // rescued from an earlier replacement.
        let (tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        tx.send(9).unwrap();
        let mut sink: VecDeque<i32> = VecDeque::from(vec![7, 8]);
        assert_eq!(drain_queued(&mut rx, &mut sink), 1);
        assert_eq!(sink.into_iter().collect::<Vec<_>>(), vec![7, 8, 9]);
    }

    #[test]
    fn reports_nothing_moved_for_an_empty_queue() {
        // Guards the log line: claiming a rescue that did not happen would be
        // as misleading as the silent loss it replaced.
        let (_tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<i32>();
        let mut sink = VecDeque::new();
        assert_eq!(drain_queued(&mut rx, &mut sink), 0);
        assert!(sink.is_empty());
    }
}

/// Truncate to at most `max_bytes`, never splitting a codepoint.
///
/// Byte slicing a string that came off the wire panics the moment a multi-byte
/// character straddles the cut. Same helper as the internal service's file
/// upload path, which learned this first.
fn truncate_on_char_boundary(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

#[cfg(test)]
mod truncate_tests {
    use super::truncate_on_char_boundary;

    #[test]
    fn does_not_split_a_codepoint() {
        // 'é' is two bytes; cutting at 1 must fall back to 0, not panic.
        assert_eq!(truncate_on_char_boundary("é", 1), "");
        assert_eq!(truncate_on_char_boundary("aé", 2), "a");
        assert_eq!(truncate_on_char_boundary("aé", 3), "aé");
    }

    #[test]
    fn returns_the_whole_string_when_it_fits() {
        assert_eq!(truncate_on_char_boundary("hello", 500), "hello");
    }

    #[test]
    fn survives_a_username_of_emoji_at_the_cut() {
        // The shape that reached the read loop: a long frame whose byte 500
        // lands inside a 4-byte emoji.
        let padded = format!("{}{}", "x".repeat(498), "🙂🙂");
        // The fixture is adversarial only if the naive slice would have blown
        // up on it -- otherwise this test passes against the bug it names.
        assert!(
            !padded.is_char_boundary(500),
            "fixture does not cut a codepoint"
        );

        let cut = truncate_on_char_boundary(&padded, 500);
        assert!(cut.len() <= 500);
        assert!(padded.starts_with(cut));
    }
}
