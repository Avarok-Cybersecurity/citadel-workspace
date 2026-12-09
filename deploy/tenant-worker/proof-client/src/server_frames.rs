//! The raw server-operation API: one frame out on the session's C2S channel, the next server
//! frame back. The bytes are whatever frames.rs (or anything else) built; nothing here reads them
//! beyond the one tag byte that tells a server frame from the channel's other traffic.

use crate::session::{js_err, ProofClient};
use citadel_multipath::server::proto::is_server_frame;
use futures::StreamExt;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::future_to_promise;

#[wasm_bindgen]
impl ProofClient {
    /// Send `frame` as it is and resolve with the next server frame the session receives
    /// (a `Uint8Array`). Workspace traffic arriving meanwhile is skipped; the caller bounds the
    /// wait, since a server that never answers leaves this pending.
    pub fn server_frame(&self, frame: Vec<u8>) -> js_sys::Promise {
        let inner = self.inner.clone();
        future_to_promise(async move {
            let mut channel = inner
                .channel
                .borrow_mut()
                .take()
                .ok_or_else(|| js_err("not connected"))?;
            let outcome = async {
                channel.tx.send(frame).await.map_err(js_err)?;
                loop {
                    let next = channel.rx.next().await;
                    let reply =
                        next.ok_or_else(|| js_err("channel closed before a server frame arrived"))?;
                    if is_server_frame(reply.as_ref()) {
                        return Ok::<_, JsValue>(js_sys::Uint8Array::from(reply.as_ref()));
                    }
                }
            }
            .await;
            *inner.channel.borrow_mut() = Some(channel);
            outcome.map(JsValue::from)
        })
    }
}
