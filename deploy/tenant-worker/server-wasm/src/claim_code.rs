//! The host's entry points for replacing an unclaimed workspace's claim code (kernel
//! `claim_code`). The object (control/claim-reissue-object.mjs) calls them once the control plane
//! has checked who is asking; neither is reachable from a session.

use crate::TenantServer;
use citadel_workspace_server_kernel::kernel::claim_code::ClaimState;
use js_sys::Promise;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::future_to_promise;

/// `{"state":"absent"}`, or `"unclaimed"` / `"claimed"` with the code's SHA-256 in hex.
fn answer(state: ClaimState) -> JsValue {
    let (state, password_sha256) = match state {
        ClaimState::Absent => ("absent", None),
        ClaimState::Unclaimed { password_sha256 } => ("unclaimed", Some(password_sha256)),
        ClaimState::Claimed { password_sha256 } => ("claimed", Some(password_sha256)),
    };
    serde_json::json!({ "state": state, "password_sha256": password_sha256 })
        .to_string()
        .into()
}

#[wasm_bindgen]
impl TenantServer {
    pub fn claim_state(&self) -> Promise {
        let ready = self.ready_kernel();
        future_to_promise(async move {
            let state = ready?.claim_state().await;
            state
                .map(answer)
                .map_err(|e| JsError::new(&format!("claim state failed: {e:?}")).into())
        })
    }

    /// Makes `code` the claim code unless the workspace is claimed; resolves to the state after.
    pub fn replace_claim_code(&self, code: String) -> Promise {
        let ready = self.ready_kernel();
        future_to_promise(async move {
            let state = ready?.replace_claim_code(&code).await;
            state.map(answer).map_err(|e| {
                JsError::new(&format!("replacing the claim code failed: {e:?}")).into()
            })
        })
    }
}
