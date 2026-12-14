//! The loopback WebSocket carrier: the WASM client opens the socket to the installed agent
//! itself, as it always has. The frames move in `pump_frames` (pump_loop.rs), which stops the
//! moment the socket closes and says how; this file is its browser end.

use super::pump_loop::{PumpChannels, PumpEnd, pump_frames};
use super::{Pump, report_end};
use crate::log;
use futures::StreamExt;
use pharos::{Filter, Observable};
use wasm_bindgen::prelude::*;
use ws_stream_wasm::{WsEvent, WsMeta};

pub(super) async fn open(ws_url: &str, pump: Pump) -> Result<(), JsValue> {
    let Pump {
        sink_rx,
        stream_tx,
        shutdown_rx,
        generation: connection_generation,
    } = pump;

    let (mut ws_meta, ws_stream) = WsMeta::connect(ws_url, None)
        .await
        .map_err(|e| JsValue::from_str(&format!("WebSocket connection failed: {:?}", e)))?;
    // The close event carries the code; the stream alone only ends.
    let closes = ws_meta
        .observe(Filter::Pointer(WsEvent::is_closed).into())
        .await
        .map_err(|e| JsValue::from_str(&format!("WebSocket close events unavailable: {:?}", e)))?;

    console_log!("WebSocket connected successfully");

    wasm_bindgen_futures::spawn_local(async move {
        // Held for the socket's life: its event bus is where `closes` comes from.
        let _ws_meta = ws_meta;
        let (ws_sink, ws_stream) = ws_stream.split();
        let end: PumpEnd = pump_frames(
            ws_sink,
            ws_stream,
            closes,
            PumpChannels {
                sink_rx,
                stream_tx,
                shutdown_rx,
            },
            &|s: &str| console_log!("{}", s),
        )
        .await;
        console_log!("WebSocket communication task ended: {}", end.reason());
        if end != PumpEnd::Shutdown {
            report_end(connection_generation, &end.reason());
        }
    });

    Ok(())
}
