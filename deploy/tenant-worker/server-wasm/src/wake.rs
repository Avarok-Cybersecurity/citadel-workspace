//! Wake-notice delivery, by the Durable Object (control/push/wake-delivery.mjs).
//!
//! The same object `push.rs` is handed also has `devices(memberId)`, a Promise of
//! `{devices: [deviceId]}`, and `notice(memberId, kind, [{deviceId, notice}])`, a Promise of what
//! went (`{sent, noTarget, tooSoon, gone, failed}`). The kernel decided and signed each notice;
//! this side only relays.

use crate::host_promise::{parse, HostPromise};
use crate::push::PushHost;
use citadel_sdk::prelude::async_trait;
use citadel_workspace_server_kernel::kernel::wake_notices::sender::{
    DeviceNotice, WakeHostRefused, WakeNoticeSender, WakeNoticeSenderHandle,
};
use citadel_workspace_types::wake_notices::WakeKind;
use serde::Deserialize;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(method, catch)]
    fn devices(this: &PushHost, member_id: &str) -> Result<js_sys::Promise, JsValue>;

    #[wasm_bindgen(method, catch)]
    fn notice(
        this: &PushHost,
        member_id: &str,
        kind: &str,
        notices: js_sys::Array,
    ) -> Result<js_sys::Promise, JsValue>;
}

#[derive(Deserialize)]
struct Devices {
    devices: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Delivered {
    sent: u32,
    no_target: u32,
    too_soon: u32,
    gone: u32,
    failed: u32,
}

struct DurableObjectWake {
    host: PushHost,
}

// SAFETY: as push.rs's DurableObjectPush: one thread, one wasm instance per Durable Object.
unsafe impl Send for DurableObjectWake {}
unsafe impl Sync for DurableObjectWake {}

/// The kernel's wake-notice delivery over `host`: none when the host sends no push.
pub fn sender(host: PushHost) -> WakeNoticeSenderHandle {
    host.key()?;
    Some(std::sync::Arc::new(DurableObjectWake { host }))
}

fn failed(detail: String) -> WakeHostRefused {
    WakeHostRefused(format!("the push host failed: {detail}"))
}

/// A host call's Promise, made before any await: a JS value is never held across one.
fn call(called: Result<js_sys::Promise, JsValue>) -> Result<HostPromise, WakeHostRefused> {
    HostPromise::from_call(called).map_err(failed)
}

async fn answer<T: serde::de::DeserializeOwned>(
    promise: HostPromise,
) -> Result<T, WakeHostRefused> {
    promise
        .await
        .map_err(|e| format!("{e:?}"))
        .and_then(|value| parse::<T>(&value))
        .map_err(failed)
}

fn kind_name(kind: WakeKind) -> &'static str {
    match kind {
        WakeKind::Basic => "Basic",
        WakeKind::Persistent => "Persistent",
        WakeKind::Call => "Call",
    }
}

/// `[{deviceId, notice: Uint8Array}]`, built before any await: a JS value is never held across one.
fn notices_js(notices: &[DeviceNotice]) -> Result<js_sys::Array, WakeHostRefused> {
    let array = js_sys::Array::new();
    for n in notices {
        let entry = js_sys::Object::new();
        let bytes = js_sys::Uint8Array::from(n.notice.as_slice());
        for (key, value) in [
            ("deviceId", JsValue::from(n.device_id.as_str())),
            ("notice", bytes.into()),
        ] {
            js_sys::Reflect::set(&entry, &key.into(), &value)
                .map_err(|e| failed(format!("{e:?}")))?;
        }
        array.push(&entry);
    }
    Ok(array)
}

#[async_trait]
impl WakeNoticeSender for DurableObjectWake {
    async fn devices(&self, user_id: &str) -> Result<Vec<String>, WakeHostRefused> {
        let promise = call(self.host.devices(user_id))?;
        Ok(answer::<Devices>(promise).await?.devices)
    }

    async fn send(
        &self,
        user_id: &str,
        kind: WakeKind,
        notices: Vec<DeviceNotice>,
    ) -> Result<(), WakeHostRefused> {
        let promise = call(
            self.host
                .notice(user_id, kind_name(kind), notices_js(&notices)?),
        )?;
        let Delivered {
            sent,
            no_target,
            too_soon,
            gone,
            failed,
        } = answer(promise).await?;
        let missed = no_target + too_soon + gone + failed;
        if missed > 0 {
            let detail = format!(
                "[tenant] a wake notice reached {sent} of {} devices: {no_target} unsubscribed, \
                 {too_soon} pushed to moments ago, {gone} gone, {failed} failed",
                sent + missed
            );
            web_sys::console::warn_1(&detail.into());
        }
        if sent == 0 && gone + failed > 0 {
            return Err(WakeHostRefused(format!(
                "no device took the notice: {gone} gone, {failed} failed"
            )));
        }
        Ok(())
    }
}
