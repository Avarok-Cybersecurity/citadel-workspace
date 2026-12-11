//! The port carrier: frames to and from an object the page hands this client, which is how
//! it reaches the in-page agent's Worker (typescript-client `WorkerAgentTransport`). The
//! page's object owns the postMessage envelope; this side sees only frames.

use super::{Pump, deliver_frame, report_end};
use crate::log;
use citadel_io::tokio::sync::mpsc;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// `AgentFramePort` in typescript-client src/transport/agent-transport.ts.
    pub type AgentFramePort;

    #[wasm_bindgen(method, catch)]
    fn send(this: &AgentFramePort, frame: &str) -> Result<(), JsValue>;

    #[wasm_bindgen(method)]
    fn attach(
        this: &AgentFramePort,
        on_frame: &Closure<dyn FnMut(String)>,
        on_close: &Closure<dyn FnMut(String)>,
    );

    #[wasm_bindgen(method)]
    fn detach(this: &AgentFramePort);
}

enum Inbound {
    Frame(String),
    Closed(String),
}

pub(super) fn open(port: AgentFramePort, pump: Pump) {
    let Pump {
        mut sink_rx,
        stream_tx,
        mut shutdown_rx,
        generation,
    } = pump;
    let (inbound_tx, mut inbound_rx) = mpsc::unbounded_channel::<Inbound>();
    let frames = inbound_tx.clone();
    let on_frame = Closure::<dyn FnMut(String)>::new(move |frame: String| {
        let _ = frames.send(Inbound::Frame(frame));
    });
    let on_close = Closure::<dyn FnMut(String)>::new(move |reason: String| {
        let _ = inbound_tx.send(Inbound::Closed(reason));
    });
    port.attach(&on_frame, &on_close);
    console_log!("Attached to the agent port");

    wasm_bindgen_futures::spawn_local(async move {
        let mut ended = "Agent port communication task ended".to_string();
        loop {
            citadel_io::tokio::select! {
                _terminated = &mut shutdown_rx => {
                    console_log!("Shutdown signal received");
                    break;
                }
                Some(payload) = sink_rx.recv() => {
                    match serde_json::to_string(&payload) {
                        Ok(json) => {
                            if let Err(e) = port.send(&json) {
                                console_log!("Error sending to the agent port: {:?}", e);
                                break;
                            }
                        }
                        Err(e) => {
                            console_log!("Error serializing payload: {:?}", e);
                            break;
                        }
                    }
                }
                Some(inbound) = inbound_rx.recv() => match inbound {
                    Inbound::Frame(text) => {
                        if !deliver_frame(&stream_tx, &text) {
                            break;
                        }
                    }
                    Inbound::Closed(reason) => {
                        ended = format!("The agent closed: {reason}");
                        break;
                    }
                },
                else => break,
            }
        }
        // Before the closures drop: the page holds frames until the next attach, so a
        // restart over the same agent loses none, and nothing calls a dropped closure.
        port.detach();
        drop((on_frame, on_close));
        console_log!("{}", ended);
        report_end(generation, &ended);
    });
}
