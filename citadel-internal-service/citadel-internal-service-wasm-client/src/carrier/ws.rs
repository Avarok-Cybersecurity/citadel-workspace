//! The loopback WebSocket carrier: the WASM client opens the socket to the installed agent
//! itself, as it always has. Moved here unchanged from lib.rs's `init_inner` when the port
//! carrier (carrier/port.rs) was added beside it; the frame decode and the death report it
//! did inline are now `deliver_frame` and `report_end`, shared with the port.

use super::{Pump, deliver_frame, report_end};
use crate::log;
use crate::truncate_on_char_boundary;
use wasm_bindgen::prelude::*;
use ws_stream_wasm::{WsMessage, WsMeta};

pub(super) async fn open(ws_url: &str, pump: Pump) -> Result<(), JsValue> {
    let Pump {
        mut sink_rx,
        stream_tx,
        mut shutdown_rx,
        generation: connection_generation,
    } = pump;

    // Connect to WebSocket and spawn communication task
    let (_ws_meta, ws_stream) = WsMeta::connect(ws_url, None)
        .await
        .map_err(|e| JsValue::from_str(&format!("WebSocket connection failed: {:?}", e)))?;

    console_log!("WebSocket connected successfully");

    // Spawn task to handle WebSocket communication
    wasm_bindgen_futures::spawn_local(async move {
        use futures::{SinkExt, StreamExt};

        let (mut ws_sink, mut ws_stream) = ws_stream.split();

        loop {
            citadel_io::tokio::select! {
                _terminated = &mut shutdown_rx => {
                    console_log!("Shutdown signal received");
                    break;
                }
                // Handle outgoing messages from sink_rx
                Some(payload) = sink_rx.recv() => {
                    match serde_json::to_string(&payload) {
                        Ok(json) => {
                            //debug_log!("Sending JSON to server: {}", json);
                            let message = WsMessage::Text(json);
                            if let Err(e) = ws_sink.send(message).await {
                                console_log!("Error sending WebSocket message: {:?}", e);
                                break;
                            }
                            // Success case: No log needed - reduces console noise significantly
                            // (removed verbose "JSON message sent successfully" log)
                        }
                        Err(e) => {
                            console_log!("Error serializing payload: {:?}", e);
                            break;
                        }
                    }
                }

                // Handle incoming messages from WebSocket
                Some(message) = ws_stream.next() => {
                    match message {
                        WsMessage::Text(text) => {
                            // DEBUG: Log raw JSON for ListRegisteredPeersResponse to trace HashMap data
                            //
                            // Sliced by byte, this panicked when byte 500 fell
                            // mid-codepoint -- a registered peer with an emoji
                            // or CJK username near that offset was enough. The
                            // panic lands in the WebSocket read loop, so a debug
                            // log line killed the user's connection to their own
                            // agent.
                            if text.contains("ListRegisteredPeersResponse") {
                                console_log!(
                                    "[WASM-DEBUG] Raw JSON (ListRegisteredPeersResponse): {}",
                                    truncate_on_char_boundary(&text, 500)
                                );
                            }

                            if !deliver_frame(&stream_tx, &text) {
                                break;
                            }
                        }
                        WsMessage::Binary(_) => {
                            console_log!("Received binary message (not supported)");
                        }
                    }
                }

                else => {
                    console_log!("WebSocket streams closed");
                    break;
                }
            }
        }

        console_log!("WebSocket communication task ended");

        report_end(connection_generation, "WebSocket communication task ended");
    });

    Ok(())
}
