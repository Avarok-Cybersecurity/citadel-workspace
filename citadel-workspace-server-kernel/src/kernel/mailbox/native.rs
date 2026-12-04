//! A native server's mailbox: `SharedMailbox`, in memory. A restart empties it; a sender's
//! outbox still holds every message until its recipient acks, so nothing is lost, only
//! deposited again. A native server sends no push: it has no push service's keys.

use super::MailboxHost;
use citadel_multipath::path::{Batch, Deposit, DeviceKey};
use citadel_multipath::server::{
    Conversation, Expired, MailboxStore, Quota, SharedMailbox, StoreError,
};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};

pub struct NativeMailbox(SharedMailbox);

impl NativeMailbox {
    pub fn new(quota: Quota) -> Self {
        Self(SharedMailbox::new(quota))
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

    async fn publish(&self, _: &str, dev: DeviceId, key: DeviceKey) -> Result<(), StoreError> {
        self.0.publish(dev, key).await
    }

    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        self.0.devices(cid).await
    }

    async fn deposited(&self, _: DeviceId, _: Cursor, _: Instant, _: Conversation) {}

    async fn acked(&self, _: DeviceId, _: Cursor) {}
}
