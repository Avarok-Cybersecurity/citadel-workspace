//! The mailbox (MultipathMessenger part 3.3), kept in the object's SQLite storage by the
//! kernel's `SqlMailbox`, and the object's wake-up of a member's devices when an item waits for
//! one whose app is closed.
//!
//! The object passes `{ deposited(notice), acked(notice) }` (control/push/mailbox-wake.mjs):
//! `deposited` gets `{ userId, deviceId, conversation: "direct" | "group", upTo: bigint,
//! expiresMs, notice: Uint8Array }`, `notice` the signed `MailboxCatchUp` that is the only thing a
//! push may carry (kernel::mailbox::catch_up); `acked` gets `{ userId, deviceId, upTo: bigint }`,
//! and each returns a
//! Promise. What they resolve to is the object's business; a rejection is logged here, since a
//! wake-up that failed is retried by nobody but the sender's own outbox, and the deposit itself
//! stands either way.

use crate::host_promise::HostPromise;
use citadel_multipath::path::{Batch, Deposit, DeviceKey};
use citadel_multipath::server::{Conversation, Expired, Quota, StoreError};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use citadel_sdk::prelude::{async_trait, SqlHost};
use citadel_workspace_server_kernel::kernel::mailbox::sql::SqlMailbox;
use citadel_workspace_server_kernel::kernel::mailbox::{device_hex, CatchUp, MailboxHost};
use js_sys::{BigInt, Object, Reflect};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// The object the Durable Object hands in; see the module docs.
    pub type MailboxWake;

    #[wasm_bindgen(method, catch)]
    fn deposited(this: &MailboxWake, notice: JsValue) -> Result<js_sys::Promise, JsValue>;

    #[wasm_bindgen(method, catch)]
    fn acked(this: &MailboxWake, notice: JsValue) -> Result<js_sys::Promise, JsValue>;
}

struct DurableObjectMailbox {
    store: SqlMailbox,
    wake: MailboxWake,
}

// SAFETY: wasm32 without threads has one thread, and each Durable Object gets its own wasm
// instance (see worker.mjs), so this handle is never reached from another thread or object.
unsafe impl Send for DurableObjectMailbox {}
unsafe impl Sync for DurableObjectMailbox {}

/// The kernel's mailbox host over the object's SQL storage (`sql`) and its wake-up (`wake`).
pub fn host(sql: Arc<dyn SqlHost>, quota: Quota, wake: MailboxWake) -> Arc<dyn MailboxHost> {
    Arc::new(DurableObjectMailbox {
        store: SqlMailbox::new(sql, quota),
        wake,
    })
}

fn failed(what: &str, detail: String) {
    web_sys::console::error_1(&format!("[tenant] mailbox {what} failed: {detail}").into());
}

/// A deposit's conversation, expiry and signed catch-up, which an ack's notice does not carry.
struct Waiting {
    conversation: &'static str,
    expires_ms: u64,
    notice: Vec<u8>,
}

/// `{ userId, deviceId, upTo }`, plus `conversation` and `expiresMs` for a deposit, as a JS
/// object; `upTo` a BigInt, since a cursor is a u64.
fn notice(
    user_id: &str,
    dev: DeviceId,
    up_to: Cursor,
    waiting: Option<&Waiting>,
) -> Result<JsValue, String> {
    let object = Object::new();
    let mut fields = vec![
        ("userId", JsValue::from_str(user_id)),
        ("deviceId", JsValue::from_str(&device_hex(dev))),
        ("upTo", BigInt::from(up_to.0).into()),
    ];
    if let Some(w) = waiting {
        fields.push(("conversation", JsValue::from_str(w.conversation)));
        fields.push(("expiresMs", JsValue::from_f64(w.expires_ms as f64)));
        fields.push((
            "notice",
            js_sys::Uint8Array::from(w.notice.as_slice()).into(),
        ));
    }
    for (name, value) in &fields {
        Reflect::set(&object, &JsValue::from_str(name), value).map_err(|e| format!("{e:?}"))?;
    }
    Ok(object.into())
}

impl DurableObjectMailbox {
    /// Tells the object, through `call`, about `dev` of `user`'s account; logs whatever goes wrong.
    async fn tell(
        &self,
        what: &str,
        user: &str,
        dev: DeviceId,
        up_to: Cursor,
        waiting: Option<Waiting>,
        call: fn(&MailboxWake, JsValue) -> Result<js_sys::Promise, JsValue>,
    ) {
        // Built and called before the await: a JS value is never held across one.
        let promise = notice(user, dev, up_to, waiting.as_ref())
            .and_then(|n| HostPromise::from_call(call(&self.wake, n)));
        match promise {
            Ok(promise) => {
                if let Err(e) = promise.await {
                    failed(what, format!("{e:?}"));
                }
            }
            Err(e) => failed(what, e),
        }
    }
}

#[async_trait]
impl MailboxHost for DurableObjectMailbox {
    async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        at: Instant,
    ) -> Result<Deposit, StoreError> {
        self.store.deposit(to, env, at).await
    }

    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError> {
        self.store.take(dev, after, max).await
    }

    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError> {
        self.store.ack(dev, up_to).await
    }

    async fn expire(&self, now: Instant, until: Instant) -> Result<Vec<Expired>, StoreError> {
        self.store.expire(now, until).await
    }

    async fn publish(
        &self,
        user_id: &str,
        dev: DeviceId,
        key: DeviceKey,
    ) -> Result<(), StoreError> {
        self.store.publish(user_id, dev, key).await
    }

    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        self.store.devices(cid).await
    }

    async fn revoke(&self, dev: DeviceId) -> Result<(), StoreError> {
        self.store.revoke(dev).await
    }

    async fn user_of(&self, dev: DeviceId) -> Result<Option<String>, StoreError> {
        self.store.user_of(dev).await
    }

    async fn deposited(&self, c: CatchUp) {
        let conversation = match c.conversation {
            Conversation::Direct => "direct",
            Conversation::Group => "group",
        };
        let waiting = Waiting {
            conversation,
            expires_ms: c.expires_at.0,
            notice: c.notice,
        };
        let (user, to, up_to) = (c.user_id, c.to, c.up_to);
        self.tell(
            "wake-up",
            &user,
            to,
            up_to,
            Some(waiting),
            MailboxWake::deposited,
        )
        .await
    }

    async fn acked(&self, dev: DeviceId, up_to: Cursor) {
        let user = match self.store.user_of(dev).await {
            Ok(Some(user)) => user,
            Ok(None) => return failed("ack", format!("{dev:?} has no account on record")),
            Err(e) => return failed("ack", format!("{e:?}")),
        };
        self.tell("ack", &user, dev, up_to, None, MailboxWake::acked)
            .await
    }
}
