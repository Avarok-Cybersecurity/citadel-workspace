//! A mailbox kept in rows (`MailboxRows`), so it outlives the process or object holding it.
//!
//! The rules are `MailboxCore`'s and nowhere else: the store keeps a core in memory, asks it,
//! and writes exactly the rows the core changed. Nothing here restates a quota, an expiry or an
//! ack range. A write the host refuses leaves the core ahead of the rows, so the core is dropped
//! and rebuilt from the rows on the next operation. One lock serialises operations, so no two
//! interleave across the host's await. The core holds at most the configured `total_bytes`.

use super::rows::{DeviceRow, ItemRow, MailboxRows, RowChange};
use citadel_multipath::path::{Batch, Deposit, DeviceKey, Held};
use citadel_multipath::server::{Expired, MailboxCore, Quota, StoreError};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use futures::lock::Mutex;
use std::collections::BTreeMap;

struct Loaded {
    core: MailboxCore,
    /// The account each published device belongs to, for waking it.
    users: BTreeMap<DeviceId, String>,
}

type Changes = Vec<RowChange>;

pub struct StoredMailbox<R> {
    rows: R,
    quota: Quota,
    state: Mutex<Option<Loaded>>,
}

impl<R: MailboxRows> StoredMailbox<R> {
    pub fn over(rows: R, quota: Quota) -> Self {
        Self {
            rows,
            quota,
            state: Mutex::new(None),
        }
    }

    /// Runs `op` on the loaded core, then writes what it changed.
    async fn with<T>(
        &self,
        op: impl FnOnce(&mut Loaded) -> Result<(T, Changes), StoreError>,
    ) -> Result<T, StoreError> {
        let mut guard = self.state.lock().await;
        if guard.is_none() {
            *guard = Some(self.load().await?);
        }
        let (out, changes) = op(guard.as_mut().expect("loaded above"))?;
        if changes.is_empty() {
            return Ok(out);
        }
        if let Err(e) = self.rows.apply(changes).await {
            *guard = None;
            return Err(StoreError::Io(format!("the mailbox was not saved: {e}")));
        }
        Ok(out)
    }

    async fn load(&self) -> Result<Loaded, StoreError> {
        let rows = self.rows.load().await.map_err(StoreError::Io)?;
        let mut held: BTreeMap<DeviceId, Vec<(Cursor, Held, Instant)>> = BTreeMap::new();
        for row in rows.items {
            let item = Held::decode(&row.held).map_err(|e| {
                StoreError::Io(format!("a saved mailbox item is unreadable: {e:?}"))
            })?;
            held.entry(row.dev)
                .or_default()
                .push((row.at, item, row.expires_at));
        }
        let mut loaded = Loaded {
            core: MailboxCore::new(self.quota),
            users: BTreeMap::new(),
        };
        for row in rows.devices {
            let items = held.remove(&row.dev).unwrap_or_default();
            loaded.core.restore(row.dev, row.key, row.last, items);
            loaded.users.insert(row.dev, row.user_id);
        }
        Ok(loaded)
    }

    pub async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        expires_at: Instant,
    ) -> Result<Deposit, StoreError> {
        self.with(|s| {
            let (id, item) = (env.header.id, Held::Envelope(env.clone()).encode());
            let d = s.core.deposit(to, env, expires_at)?;
            let at = d.pointer.cursor;
            let changes = vec![
                item_row(to, at, id.0, item, d.expires_at),
                RowChange::Last { dev: to, at },
            ];
            Ok((d, changes))
        })
        .await
    }

    pub async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError> {
        self.with(|s| Ok((s.core.take(dev, after, max), vec![])))
            .await
    }

    pub async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError> {
        self.with(|s| {
            let gone = s.core.ack(dev, up_to);
            let changes = gone
                .into_iter()
                .map(|at| RowChange::Remove { dev, at })
                .collect();
            Ok(((), changes))
        })
        .await
    }

    pub async fn expire(&self, now: Instant, until: Instant) -> Result<Vec<Expired>, StoreError> {
        self.with(|s| {
            let changed = s.core.expire(now, until);
            let mut changes: Changes = changed
                .removed
                .iter()
                .map(|&(dev, at)| RowChange::Remove { dev, at })
                .collect();
            for (dev, at, receipt, expires_at) in changed.receipts {
                let item = Held::Expired(receipt).encode();
                changes.push(item_row(dev, at, receipt.id.0, item, expires_at));
                changes.push(RowChange::Last { dev, at });
            }
            Ok((changed.expired, changes))
        })
        .await
    }

    pub async fn publish(
        &self,
        user_id: &str,
        dev: DeviceId,
        key: DeviceKey,
    ) -> Result<(), StoreError> {
        self.with(|s| {
            s.core.publish(dev, key.clone());
            s.users.insert(dev, user_id.to_string());
            let last = s.core.last(dev).expect("published above");
            let row = DeviceRow {
                dev,
                user_id: user_id.to_string(),
                key,
                last,
            };
            Ok(((), vec![RowChange::Device(row)]))
        })
        .await
    }

    pub async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        self.with(|s| Ok((s.core.devices(cid), vec![]))).await
    }

    pub async fn revoke(&self, dev: DeviceId) -> Result<(), StoreError> {
        self.with(|s| {
            s.users.remove(&dev);
            let gone = s.core.revoke(dev);
            let mut changes: Changes = gone
                .into_iter()
                .map(|at| RowChange::Remove { dev, at })
                .collect();
            changes.push(RowChange::Forget(dev));
            Ok(((), changes))
        })
        .await
    }

    /// The account `dev` published its key under, if it did.
    pub async fn user_of(&self, dev: DeviceId) -> Result<Option<String>, StoreError> {
        self.with(|s| Ok((s.users.get(&dev).cloned(), vec![])))
            .await
    }
}

fn item_row(dev: DeviceId, at: Cursor, id: [u8; 16], held: Vec<u8>, until: Instant) -> RowChange {
    RowChange::Item(ItemRow {
        dev,
        at,
        id,
        held,
        expires_at: until,
    })
}
