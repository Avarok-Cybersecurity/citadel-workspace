//! The loopback socket's frame pump (ws.rs), generic over its ends so it runs without a
//! browser: the socket's sink and stream, the stream of its close events, the connector's
//! channels, and `note` for what it has to say. Returns why it stopped.

use super::deliver_frame;
use crate::truncate_on_char_boundary;
use citadel_internal_service_types::InternalServicePayload;
use citadel_io::tokio::sync::{mpsc, oneshot};
use futures::{FutureExt, Sink, SinkExt, Stream, StreamExt};
use ws_stream_wasm::{WsEvent, WsMessage};

/// Why the pump stopped.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PumpEnd {
    /// The connection was torn down on purpose.
    Shutdown,
    /// The socket closed, with the close event's code.
    Closed {
        code: u16,
        clean: bool,
    },
    /// The socket's stream ended and no close event said how.
    StreamEnded,
    SendFailed(String),
    Unserialisable(String),
    /// The connector stopped listening for inbound frames.
    NobodyListening,
}

impl PumpEnd {
    /// What JavaScript is told (onWasmWebSocketDisconnected); the page reads the code from it.
    pub(crate) fn reason(&self) -> String {
        match self {
            PumpEnd::Shutdown => "WebSocket shut down".to_string(),
            PumpEnd::Closed { code, clean } => {
                format!(
                    "WebSocket closed with code {code} ({})",
                    if *clean { "clean" } else { "not clean" }
                )
            }
            PumpEnd::StreamEnded => "WebSocket stream ended".to_string(),
            PumpEnd::SendFailed(e) => format!("WebSocket send failed: {e}"),
            PumpEnd::Unserialisable(e) => format!("A frame could not be serialised: {e}"),
            PumpEnd::NobodyListening => "Nobody is reading the WebSocket's frames".to_string(),
        }
    }
}

pub(crate) struct PumpChannels {
    pub(crate) sink_rx: mpsc::UnboundedReceiver<InternalServicePayload>,
    pub(crate) stream_tx: mpsc::UnboundedSender<std::io::Result<InternalServicePayload>>,
    pub(crate) shutdown_rx: oneshot::Receiver<()>,
}

/// The close event's code if one is already waiting; other events before it are passed over.
fn waiting_close<E: Stream<Item = WsEvent> + Unpin>(closes: &mut E) -> PumpEnd {
    loop {
        match closes.next().now_or_never() {
            Some(Some(WsEvent::Closed(ev))) => {
                return PumpEnd::Closed {
                    code: ev.code,
                    clean: ev.was_clean,
                };
            }
            Some(Some(_)) => continue,
            Some(None) | None => return PumpEnd::StreamEnded,
        }
    }
}

/// Moves frames until the socket, the connector or a teardown ends it.
///
/// Each arm handles its stream ending. `Some(x) = next()` arms used to: an ended stream only
/// disabled its arm, and `else` waited for every arm, so with the outgoing channel still open
/// a dead socket was noticed only when the page next sent a frame (~15 s, with no close code).
pub(crate) async fn pump_frames<S, I, E>(
    mut ws_sink: S,
    mut ws_stream: I,
    mut closes: E,
    channels: PumpChannels,
    note: &dyn Fn(&str),
) -> PumpEnd
where
    S: Sink<WsMessage> + Unpin,
    S::Error: std::fmt::Debug,
    I: Stream<Item = WsMessage> + Unpin,
    E: Stream<Item = WsEvent> + Unpin,
{
    let PumpChannels {
        mut sink_rx,
        stream_tx,
        mut shutdown_rx,
    } = channels;
    let mut outgoing_open: bool = true;
    let mut closes_open: bool = true;
    loop {
        citadel_io::tokio::select! {
            _terminated = &mut shutdown_rx => return PumpEnd::Shutdown,
            event = closes.next(), if closes_open => match event {
                Some(WsEvent::Closed(ev)) => return PumpEnd::Closed { code: ev.code, clean: ev.was_clean },
                Some(_) => {}
                None => closes_open = false,
            },
            payload = sink_rx.recv(), if outgoing_open => match payload {
                Some(payload) => match serde_json::to_string(&payload) {
                    Ok(json) => {
                        if let Err(e) = ws_sink.send(WsMessage::Text(json)).await {
                            return PumpEnd::SendFailed(format!("{e:?}"));
                        }
                    }
                    Err(e) => return PumpEnd::Unserialisable(e.to_string()),
                },
                // The connector dropped its sender: nothing more to send, frames may still come in.
                None => outgoing_open = false,
            },
            message = ws_stream.next() => match message {
                Some(WsMessage::Text(text)) => {
                    // Sliced on a char boundary: by byte it panicked on a multi-byte name near 500.
                    if text.contains("ListRegisteredPeersResponse") {
                        note(&format!("[WASM-DEBUG] Raw JSON (ListRegisteredPeersResponse): {}", truncate_on_char_boundary(&text, 500)));
                    }
                    if !deliver_frame(&stream_tx, &text) {
                        return PumpEnd::NobodyListening;
                    }
                }
                Some(WsMessage::Binary(_)) => note("Received binary message (not supported)"),
                None => return waiting_close(&mut closes),
            },
        }
    }
}

#[cfg(test)]
#[path = "pump_loop_tests.rs"]
mod tests;
