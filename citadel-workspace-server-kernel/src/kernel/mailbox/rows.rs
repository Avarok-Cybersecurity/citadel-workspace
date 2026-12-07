//! The mailbox as rows, whatever keeps them: a Durable Object's SQLite (`sql`) or a native
//! server's account backend (`kv`). `StoredMailbox` decides every row; a `MailboxRows` only
//! reads them all back and writes the ones it is handed.

use citadel_multipath::path::DeviceKey;
use citadel_multipath::{Cursor, DeviceId, Instant};

/// A published device: whose it is, its key, and the last cursor its mailbox handed out.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeviceRow {
    pub dev: DeviceId,
    pub user_id: String,
    pub key: DeviceKey,
    pub last: Cursor,
}

/// One held item (`citadel_multipath::path::Held`, encoded) at `at` in `dev`'s mailbox.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ItemRow {
    pub dev: DeviceId,
    pub at: Cursor,
    pub id: [u8; 16],
    pub held: Vec<u8>,
    pub expires_at: Instant,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RowChange {
    /// Insert or replace the device's row.
    Device(DeviceRow),
    /// Insert the item at its cursor, which the mailbox never hands out twice.
    Item(ItemRow),
    /// The device's mailbox handed out `at`.
    Last {
        dev: DeviceId,
        at: Cursor,
    },
    Remove {
        dev: DeviceId,
        at: Cursor,
    },
    /// The device's row goes; its items were removed first.
    Forget(DeviceId),
}

#[derive(Debug, Default)]
pub struct Rows {
    pub devices: Vec<DeviceRow>,
    pub items: Vec<ItemRow>,
}

#[async_trait::async_trait]
pub trait MailboxRows: Send + Sync {
    async fn load(&self) -> Result<Rows, String>;
    /// Writes `changes` in order. A host that cannot write them all at once must write them in
    /// order, so a failure part way leaves what `load` can read back (see `kv`).
    async fn apply(&self, changes: Vec<RowChange>) -> Result<(), String>;
}
