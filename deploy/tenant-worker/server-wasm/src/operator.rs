//! The control-plane Worker's check of a signed operator request (`citadel-support-signature`'s
//! operator format: the owner's stats dashboard). Like `verify_support_request` it runs on an
//! instance of this module of its own (control/support-verifier.mjs), before anything is read.

use crate::support::millis;
use citadel_support_signature::{verify_operator, OperatorAction, SignedOperatorRequest};
use js_sys::{Object, Reflect};
use wasm_bindgen::prelude::*;

fn set(target: &Object, name: &str, value: JsValue) -> Result<(), JsError> {
    Reflect::set(target, &name.into(), &value)
        .map(|_| ())
        .map_err(|_| JsError::new("cannot build the verified operator request"))
}

/// `body` (the request's JSON text) verified against `public_key` for `audience` at `now_ms`.
/// Returns `{ ok: true, nonce, expires_at_ms, action }`, `action` being `"read_snapshot"` or
/// `"fetch_live"`, or `{ ok: false, reason }`. The nonce is the caller's to claim. Throws only
/// when the arguments themselves are wrong.
#[wasm_bindgen]
pub fn verify_operator_request(
    public_key: &str,
    body: &str,
    audience: &str,
    now_ms: f64,
) -> Result<Object, JsError> {
    let now_ms = millis(now_ms)?;
    let out = Object::new();
    let verified = serde_json::from_str::<SignedOperatorRequest>(body)
        .map_err(|e| format!("the body is not a signed operator request: {e}"))
        .and_then(|signed| {
            verify_operator(public_key, &signed, audience, now_ms)
                .map_err(|refusal| refusal.describe("operator"))
        });
    match verified {
        Ok(request) => {
            let action = match request.action {
                OperatorAction::ReadSnapshot => "read_snapshot",
                OperatorAction::FetchLive => "fetch_live",
            };
            set(&out, "ok", true.into())?;
            set(&out, "nonce", request.nonce.into())?;
            set(&out, "expires_at_ms", (request.expires_at_ms as f64).into())?;
            set(&out, "action", action.into())?;
        }
        Err(reason) => {
            set(&out, "ok", false.into())?;
            set(&out, "reason", reason.into())?;
        }
    }
    Ok(out)
}
