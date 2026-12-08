//! What the kernel asks of whoever keeps the mailbox. Object-safe and `Send`, so the kernel holds
//! one `Arc<dyn MailboxHost>` whatever the host is.

use citadel_multipath::path::{Batch, Deposit, DeviceKey};
use citadel_multipath::server::{Conversation, Expired, StoreError};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};

/// The mailbox store (`citadel_multipath::server::MailboxStore`'s operations, each atomic) and
/// the wake-up side of the notifier (`DepositNotifier`).
#[async_trait::async_trait]
pub trait MailboxHost: Send + Sync {
    /// Idempotent on the envelope's id; refused over the host's quota.
    async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        expires_at: Instant,
    ) -> Result<Deposit, StoreError>;
    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError>;
    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError>;
    /// Removes what expired by `now`; each expired envelope leaves its sender a receipt held
    /// until `receipts_until`.
    async fn expire(
        &self,
        now: Instant,
        receipts_until: Instant,
    ) -> Result<Vec<Expired>, StoreError>;
    /// `dev`, a device of the account `user_id`, publishes its key.
    async fn publish(&self, user_id: &str, dev: DeviceId, key: DeviceKey)
        -> Result<(), StoreError>;
    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError>;
    /// `dev` was revoked: its box and everything in it go, and deposits to it are refused.
    async fn revoke(&self, dev: DeviceId) -> Result<(), StoreError>;
    /// An item of `conversation` waits for `to`, which has no live session.
    async fn deposited(
        &self,
        to: DeviceId,
        up_to: Cursor,
        expires_at: Instant,
        conversation: Conversation,
    );
    /// `dev` acked its mailbox through `up_to`.
    async fn acked(&self, dev: DeviceId, up_to: Cursor);
}
