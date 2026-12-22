//! Push targets, kept by the Durable Object (control/push/tenant-push.mjs).
//!
//! The object passes `{ key(), register(memberId, deviceId, subscription), unregister(memberId,
//! deviceId), forgetMember(memberId) }`: `key()` is the VAPID public key or null when the
//! deployment sends no push, and the others return Promises of `{registered: true}` /
//! `{unregistered: true}` / `{forgotten: true}` or `{refused}`.
//! The VAPID private key and the subscriptions stay in the object; this side only relays.

use crate::host_promise::{parse, HostPromise};
use citadel_sdk::prelude::async_trait;
use citadel_workspace_server_kernel::kernel::push_targets::{
    PushRefused, PushSubscriptionIn, PushTargetHost, PushTargetHostHandle,
};
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// The object the Durable Object hands in; see the module docs.
    pub type PushHost;

    #[wasm_bindgen(method)]
    pub(crate) fn key(this: &PushHost) -> Option<String>;

    #[wasm_bindgen(method, catch)]
    fn register(
        this: &PushHost,
        member_id: &str,
        device_id: &str,
        subscription: JsValue,
    ) -> Result<js_sys::Promise, JsValue>;

    #[wasm_bindgen(method, catch)]
    fn unregister(
        this: &PushHost,
        member_id: &str,
        device_id: &str,
    ) -> Result<js_sys::Promise, JsValue>;

    #[wasm_bindgen(method, catch, js_name = forgetMember)]
    fn forget_member(this: &PushHost, member_id: &str) -> Result<js_sys::Promise, JsValue>;
}

#[derive(Deserialize)]
#[serde(untagged)]
enum HostAnswer {
    Refused { refused: String },
    Done {},
}

/// Said to the member when the host failed rather than refused; the object logs the detail.
const HOST_FAILED: &str = "push notifications could not be set up just now";

struct DurableObjectPush {
    host: PushHost,
    key: String,
}

// SAFETY: wasm32 without threads has one thread, and each Durable Object gets its own wasm
// instance (see worker.mjs), so this handle is never reached from another thread or object.
unsafe impl Send for DurableObjectPush {}
unsafe impl Sync for DurableObjectPush {}

/// The kernel's push targets over `host`: none when the host has no push key.
pub fn targets(host: PushHost) -> PushTargetHostHandle {
    let key = host.key()?;
    Some(std::sync::Arc::new(DurableObjectPush { host, key }))
}

fn failed(detail: String) -> PushRefused {
    web_sys::console::error_1(&format!("[tenant] push host failed: {detail}").into());
    PushRefused(HOST_FAILED.to_string())
}

/// A host call's Promise, made before any await: a JS value is never held across one.
fn call(called: Result<js_sys::Promise, JsValue>) -> Result<HostPromise, PushRefused> {
    HostPromise::from_call(called).map_err(failed)
}

async fn settle(promise: HostPromise) -> Result<(), PushRefused> {
    let answer = promise
        .await
        .map_err(|e| format!("{e:?}"))
        .and_then(|value| parse::<HostAnswer>(&value))
        .map_err(failed)?;
    match answer {
        HostAnswer::Refused { refused } => Err(PushRefused(refused)),
        HostAnswer::Done {} => Ok(()),
    }
}

#[async_trait]
impl PushTargetHost for DurableObjectPush {
    fn application_server_key(&self) -> String {
        self.key.clone()
    }

    async fn register(&self, user_id: &str, sub: &PushSubscriptionIn) -> Result<(), PushRefused> {
        let promise = call(
            self.host
                .register(user_id, &sub.device_id, subscription(sub)?),
        )?;
        settle(promise).await
    }

    async fn unregister(&self, user_id: &str, device_id: &str) -> Result<(), PushRefused> {
        let promise = call(self.host.unregister(user_id, device_id))?;
        settle(promise).await
    }

    async fn forget_member(&self, user_id: &str) -> Result<(), PushRefused> {
        let promise = call(self.host.forget_member(user_id))?;
        settle(promise).await
    }
}

/// `PushSubscription.toJSON()`'s shape with the device's wake key beside it, which the object validates.
fn subscription(sub: &PushSubscriptionIn) -> Result<JsValue, PushRefused> {
    let json = serde_json::json!({
        "endpoint": sub.endpoint,
        "keys": { "p256dh": sub.p256dh, "auth": sub.auth },
        "wakeKey": sub.wake_key,
    });
    js_sys::JSON::parse(&json.to_string()).map_err(|e| failed(format!("{e:?}")))
}
