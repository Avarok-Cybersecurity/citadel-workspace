//! What the kernel asks of whoever keeps the mailbox. Object-safe and `Send`, so the kernel holds
//! one `Arc<dyn MailboxHost>` whatever the host is.

use citadel_multipath::path::{Batch, Deposit, DeviceKey};
use citadel_multipath::server::{Conversation, Expired, StoreError};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};

/// A deposit for a device with no live session, and the notice that wakes it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CatchUp {
    pub to: DeviceId,
    /// The account `to` belongs to.
    pub user_id: String,
    pub up_to: Cursor,
    /// When the deposit expires, and the notice with it.
    pub expires_at: Instant,
    pub conversation: Conversation,
    /// `notice::NoticeBody::MailboxCatchUp`, signed for `to` alone (`super::catch_up`).
    pub notice: Vec<u8>,
}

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
    /// The account `dev` published its key under, if it did.
    async fn user_of(&self, dev: DeviceId) -> Result<Option<String>, StoreError>;
    /// Something waits for a device with no live session: `catch_up` says what, and carries the
    /// signed notice that is the only thing a push may wake the device with.
    async fn deposited(&self, catch_up: CatchUp);
    /// `dev` acked its mailbox through `up_to`.
    async fn acked(&self, dev: DeviceId, up_to: Cursor);
}
