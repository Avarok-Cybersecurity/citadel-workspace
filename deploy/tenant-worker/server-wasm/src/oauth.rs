//! pq-oauth's app-facing HTTP half on a hosted workspace (contract §1): the object hands each
//! request here as plain facts (control/tenant-oauth.mjs) and turns the answer back into a
//! Response. The purge of expired handles rides the object's hourly alarm with the link purge.

use crate::support::millis;
use crate::TenantServer;
use citadel_workspace_server_kernel::kernel::external_apps::http::HttpCall;
use js_sys::Promise;
use serde::Serialize;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::future_to_promise;

/// At most this many expired handles go per pass; the object runs another soon when some remain.
const OAUTH_PURGE_BATCH: usize = 500;

#[derive(Serialize)]
struct Answer {
    status: u16,
    /// The JSON body, as text.
    body: String,
    allow_origin: Option<String>,
}

#[wasm_bindgen]
impl TenantServer {
    /// Resolves to the JSON text of `{status, body, allow_origin}` for one `/.citadel/oauth/*` or
    /// discovery request; `body` is itself JSON text.
    pub fn external_apps_http(
        &self,
        method: String,
        path: String,
        authorization: Option<String>,
        origin: Option<String>,
        body: String,
    ) -> Promise {
        let ready = self.ready_kernel();
        future_to_promise(async move {
            let kernel = ready?;
            let call = HttpCall { method, path, authorization, origin, body };
            let answer = kernel
                .external_apps_http(&call)
                .await
                .map_err(|e| JsError::new(&format!("pq-oauth request failed: {e:?}")))?;
            let answer = Answer {
                status: answer.status,
                body: answer.body.to_string(),
                allow_origin: answer.allow_origin,
            };
            let text = serde_json::to_string(&answer).map_err(|e| JsError::new(&e.to_string()))?;
            Ok(JsValue::from_str(&text))
        })
    }

    /// Resolves to how many expired pq-oauth handles remain after one bounded pass at `now_ms`.
    pub fn purge_external_apps(&self, now_ms: f64) -> Promise {
        let ready = self.ready_kernel();
        future_to_promise(async move {
            let kernel = ready?;
            let now_ms = millis(now_ms).map_err(JsValue::from)?;
            let remaining = kernel
                .purge_external_apps(now_ms, OAUTH_PURGE_BATCH)
                .await
                .map_err(|e| JsError::new(&format!("pq-oauth purge failed: {e:?}")))?;
            Ok(remaining.into())
        })
    }
}
