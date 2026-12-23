//! A native server's mailbox: `StoredMailbox` over the server's account backend (`kv`), so a
//! server on a stored backend keeps every deposit across a restart. A native server sends no
//! push: it has no push service's keys.

use super::kv::{KvRows, MailboxKv};
use super::stored::StoredMailbox;
use super::{CatchUp, MailboxHost};
use citadel_multipath::path::{Batch, Deposit, DeviceKey};
use citadel_multipath::server::{Expired, Quota, StoreError};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use std::sync::Arc;

pub struct NativeMailbox(StoredMailbox<KvRows>);

impl NativeMailbox {
    pub fn new(kv: Arc<dyn MailboxKv>, quota: Quota) -> Self {
        Self(StoredMailbox::over(KvRows(kv), quota))
    }
}

#[async_trait::async_trait]
impl MailboxHost for NativeMailbox {
    async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        expires_at: Instant,
    ) -> Result<Deposit, StoreError> {
        self.0.deposit(to, env, expires_at).await
    }

    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError> {
        self.0.take(dev, after, max).await
    }

    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError> {
        self.0.ack(dev, up_to).await
    }

    async fn expire(&self, now: Instant, until: Instant) -> Result<Vec<Expired>, StoreError> {
        self.0.expire(now, until).await
    }

    async fn publish(
        &self,
        user_id: &str,
        dev: DeviceId,
        key: DeviceKey,
    ) -> Result<(), StoreError> {
        self.0.publish(user_id, dev, key).await
    }

    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        self.0.devices(cid).await
    }

    async fn revoke(&self, dev: DeviceId) -> Result<(), StoreError> {
        self.0.revoke(dev).await
    }

    async fn user_of(&self, dev: DeviceId) -> Result<Option<String>, StoreError> {
        self.0.user_of(dev).await
    }

    async fn deposited(&self, _: CatchUp) {}

    async fn acked(&self, _: DeviceId, _: Cursor) {}
}
