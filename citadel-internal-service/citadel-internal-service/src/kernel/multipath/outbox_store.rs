//! The messenger's durable outbox in the agent: one row per entry in the sending account's own
//! LocalDB (the conversation store's `ConversationKv`), never a queue blob, so it lasts across a
//! restart and moves with the account between this device's two agents.
//!
//! Rows are `OutboxEntry::to_row` under `multipath-outbox/<device>/<seq>`. Their `Instant`s are
//! wall-clock milliseconds (`SystemClock`), so a resumed row's retry time and expiry still mean
//! what they meant. A row that does not decode fails the listing: an entry is never dropped,
//! since a dropped one leaves a gap its recipient waits on forever.

use crate::kernel::conversations::kv::ConversationKv;
use citadel_multipath::outbox::{OutboxEntry, OutboxStore};
use citadel_multipath::{DeviceId, Seq};
use std::fmt::Write;
use std::sync::Arc;

const PREFIX: &str = "multipath-outbox/";

fn device_part(device: DeviceId) -> String {
    let mut out = format!("{PREFIX}{:016x}-", device.cid.0);
    for byte in device.device {
        let _ = write!(out, "{byte:02x}");
    }
    out.push('/');
    out
}

/// Zero-padded, so a listing's order is seq order.
fn row_key(device: DeviceId, seq: Seq) -> String {
    format!("{}{:020}", device_part(device), seq.0)
}

pub(crate) struct KvOutboxStore(pub Arc<dyn ConversationKv>);

impl KvOutboxStore {
    async fn keys_with(&self, prefix: &str) -> Result<Vec<String>, String> {
        let mut keys: Vec<String> = self
            .0
            .keys()
            .await?
            .into_iter()
            .filter(|key| key.starts_with(prefix))
            .collect();
        keys.sort();
        Ok(keys)
    }
}

impl OutboxStore for KvOutboxStore {
    async fn put(&self, entry: &OutboxEntry) -> Result<(), String> {
        let (to, seq) = entry.key();
        self.0.set(&row_key(to, seq), entry.to_row()).await
    }

    /// Lowest seq first, each delete idempotent: a crash part-way leaves rows the recipient
    /// has acknowledged, which are sent again and acknowledged again, never a gap.
    async fn remove_up_to(&self, to: DeviceId, up_to: Seq) -> Result<(), String> {
        let last = row_key(to, up_to);
        for key in self.keys_with(&device_part(to)).await? {
            if key > last {
                break;
            }
            self.0.delete(&key).await?;
        }
        Ok(())
    }

    async fn remove(&self, to: DeviceId, seq: Seq) -> Result<(), String> {
        self.0.delete(&row_key(to, seq)).await
    }

    async fn list(&self) -> Result<Vec<OutboxEntry>, String> {
        let mut entries = Vec::new();
        for key in self.keys_with(PREFIX).await? {
            let Some(row) = self.0.get(&key).await? else {
                continue;
            };
            let entry =
                OutboxEntry::from_row(&row).map_err(|err| format!("outbox row {key}: {err:?}"))?;
            if row_key(entry.key().0, entry.key().1) != key {
                return Err(format!("outbox row {key} holds another entry"));
            }
            entries.push(entry);
        }
        Ok(entries)
    }
}
