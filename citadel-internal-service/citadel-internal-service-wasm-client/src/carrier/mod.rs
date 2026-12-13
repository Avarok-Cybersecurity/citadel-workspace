//! What carries the page's frames to its agent (typescript-client src/transport): a
//! loopback WebSocket this client opens itself, or a port the page hands it, which is how
//! the in-page agent's Worker is reached. Both carry the same InternalServicePayload JSON,
//! one frame per message, so everything above this module is the same for either.

mod port;
mod pump_loop;
mod ws;

pub use port::AgentFramePort;

use crate::connection_lifecycle::should_report_death;
use crate::{CONNECTION_GENERATION, log, on_websocket_disconnected};
use citadel_internal_service_types::InternalServicePayload;
use citadel_io::tokio::sync::{mpsc, oneshot};
use std::sync::atomic::Ordering;
use wasm_bindgen::JsValue;

pub(crate) enum Carrier {
    WebSocket(String),
    Port(AgentFramePort),
}

impl Carrier {
    pub(crate) fn describe(&self) -> String {
        match self {
            Carrier::WebSocket(url) => format!("URL: {url}"),
            Carrier::Port(_) => "an agent port".to_string(),
        }
    }
}

/// The connector's ends of one carrier, and which connection it belongs to.
pub(crate) struct Pump {
    pub(crate) sink_rx: mpsc::UnboundedReceiver<InternalServicePayload>,
    pub(crate) stream_tx: mpsc::UnboundedSender<std::io::Result<InternalServicePayload>>,
    pub(crate) shutdown_rx: oneshot::Receiver<()>,
    pub(crate) generation: u64,
}

/// Start moving frames between `carrier` and `pump` until either ends.
pub(crate) async fn open(carrier: Carrier, pump: Pump) -> Result<(), JsValue> {
    match carrier {
        Carrier::WebSocket(url) => ws::open(&url, pump).await,
        Carrier::Port(port) => {
            port::open(port, pump);
            Ok(())
        }
    }
}

/// Hands one inbound text frame to the connector; `false` once nobody is listening.
/// A frame that does not parse reaches it as an `InvalidData` error.
fn deliver_frame(
    stream_tx: &mpsc::UnboundedSender<std::io::Result<InternalServicePayload>>,
    text: &str,
) -> bool {
    match serde_json::from_str::<InternalServicePayload>(text) {
        Ok(payload) => {
            if stream_tx.send(Ok(payload)).is_err() {
                console_log!("Stream receiver closed");
                return false;
            }
            true
        }
        Err(e) => {
            console_log!("Error deserializing payload: {:?}", e);
            let err = std::io::Error::new(std::io::ErrorKind::InvalidData, e);
            stream_tx.send(Err(err)).is_ok()
        }
    }
}

/// Tells JavaScript the carrier died, unless this was a deliberate teardown.
///
/// Only if it is still the LIVE connection. `close_connection` drops the state, which ends
/// the pump -- so every deliberate teardown used to look exactly like a failure: the retry
/// modal reappeared during a restart the user had just asked for, and background services
/// were stopped on a clean sign-out.
fn report_end(generation: u64, reason: &str) {
    if should_report_death(generation, CONNECTION_GENERATION.load(Ordering::SeqCst)) {
        // Notify JavaScript that the connection has died, so the UI can show a retry modal.
        on_websocket_disconnected(reason);
    } else {
        console_log!("Connection was closed deliberately; not reporting a failure");
    }
}
