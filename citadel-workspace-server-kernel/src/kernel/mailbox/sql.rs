//! The mailbox kept in a host's SQL storage (a Durable Object's SQLite), so it outlives the
//! object's eviction.
//!
//! The rules are `MailboxCore`'s and nowhere else: the store keeps a core in memory, asks it,
//! and writes exactly the rows the core changed. Nothing here restates a quota, an expiry or an
//! ack range. A write the host refuses leaves the core ahead of the rows, so the core is dropped
//! and rebuilt from the rows on the next operation. One lock serialises operations, so no two
//! interleave across the host's await. The core holds at most the configured `total_bytes`.

use citadel_multipath::path::{Batch, Deposit, DeviceKey, Held};
use citadel_multipath::server::{Expired, MailboxCore, Quota, StoreError};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use citadel_sdk::prelude::{SqlHost, SqlRow, SqlStatement, SqlValue};
use futures::lock::Mutex;
use std::collections::BTreeMap;
use std::sync::Arc;

const SCHEMA: [&str; 2] = [
    "CREATE TABLE IF NOT EXISTS mailbox_device (cid TEXT NOT NULL, slot INTEGER NOT NULL, \
     user_id TEXT NOT NULL, key BLOB NOT NULL, last TEXT NOT NULL, PRIMARY KEY (cid, slot))",
    "CREATE TABLE IF NOT EXISTS mailbox_item (cid TEXT NOT NULL, slot INTEGER NOT NULL, \
     cursor TEXT NOT NULL, id BLOB NOT NULL, held BLOB NOT NULL, expires_at TEXT NOT NULL, \
     PRIMARY KEY (cid, slot, cursor))",
];
const DEVICES: &str = "SELECT cid, slot, user_id, key, last FROM mailbox_device";
const ITEMS: &str = "SELECT cid, slot, cursor, held, expires_at FROM mailbox_item";
const PUBLISH: &str = "INSERT INTO mailbox_device (cid, slot, user_id, key, last) \
     VALUES (?, ?, ?, ?, ?) ON CONFLICT (cid, slot) DO UPDATE SET user_id = excluded.user_id, \
     key = excluded.key";
const INSERT_ITEM: &str = "INSERT OR IGNORE INTO mailbox_item \
     (cid, slot, cursor, id, held, expires_at) VALUES (?, ?, ?, ?, ?, ?)";
const SET_LAST: &str = "UPDATE mailbox_device SET last = ? WHERE cid = ? AND slot = ?";
const DELETE_AT: &str = "DELETE FROM mailbox_item WHERE cid = ? AND slot = ? AND cursor = ?";

struct Loaded {
    core: MailboxCore,
    /// The account each published device belongs to, for waking it.
    users: BTreeMap<DeviceId, String>,
}

type Writes = Vec<SqlStatement>;

pub struct SqlMailbox {
    host: Arc<dyn SqlHost>,
    quota: Quota,
    state: Mutex<Option<Loaded>>,
}

impl SqlMailbox {
    pub fn new(host: Arc<dyn SqlHost>, quota: Quota) -> Self {
        Self {
            host,
            quota,
            state: Mutex::new(None),
        }
    }

    /// Runs `op` on the loaded core, then writes what it changed in one transaction.
    async fn with<T>(
        &self,
        op: impl FnOnce(&mut Loaded) -> Result<(T, Writes), StoreError>,
    ) -> Result<T, StoreError> {
        let mut guard = self.state.lock().await;
        if guard.is_none() {
            *guard = Some(self.load().await?);
        }
        let (out, writes) = op(guard.as_mut().expect("loaded above"))?;
        if writes.is_empty() {
            return Ok(out);
        }
        if let Err(e) = self.host.execute(writes).await {
            *guard = None;
            return Err(StoreError::Io(format!("the mailbox was not saved: {e}")));
        }
        Ok(out)
    }

    async fn load(&self) -> Result<Loaded, StoreError> {
        let mut statements: Writes = SCHEMA.iter().map(|sql| stmt(sql, vec![])).collect();
        statements.push(stmt(DEVICES, vec![]));
        statements.push(stmt(ITEMS, vec![]));
        let mut rows = self
            .host
            .execute(statements)
            .await
            .map_err(StoreError::Io)?;
        let (items, devices) = (
            rows.pop().unwrap_or_default(),
            rows.pop().unwrap_or_default(),
        );
        let mut held: BTreeMap<DeviceId, Vec<(Cursor, Held, Instant)>> = BTreeMap::new();
        for row in items {
            let item = Held::decode(&blob(&row, 3)?).map_err(|e| {
                StoreError::Io(format!("a saved mailbox item is unreadable: {e:?}"))
            })?;
            let at = Instant(number(&row, 4)?);
            held.entry(device(&row)?)
                .or_default()
                .push((Cursor(number(&row, 2)?), item, at));
        }
        let mut loaded = Loaded {
            core: MailboxCore::new(self.quota),
            users: BTreeMap::new(),
        };
        for row in devices {
            let dev = device(&row)?;
            let key = DeviceKey(blob(&row, 3)?);
            let last = Cursor(number(&row, 4)?);
            loaded
                .core
                .restore(dev, key, last, held.remove(&dev).unwrap_or_default());
            loaded.users.insert(dev, text(&row, 2)?);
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
            let writes = vec![
                insert(to, at, id.0, item, d.expires_at),
                stmt(SET_LAST, [vec![num(at.0)], dev_of(to)].concat()),
            ];
            Ok((d, writes))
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
            Ok((
                (),
                gone.into_iter()
                    .map(|c| stmt(DELETE_AT, at_of(dev, c)))
                    .collect(),
            ))
        })
        .await
    }

    pub async fn expire(&self, now: Instant, until: Instant) -> Result<Vec<Expired>, StoreError> {
        self.with(|s| {
            let changed = s.core.expire(now, until);
            let mut writes: Writes = changed
                .removed
                .iter()
                .map(|(d, c)| stmt(DELETE_AT, at_of(*d, *c)))
                .collect();
            for (dev, at, receipt, expires_at) in changed.receipts {
                let item = Held::Expired(receipt).encode();
                writes.push(insert(dev, at, receipt.id.0, item, expires_at));
                writes.push(stmt(SET_LAST, [vec![num(at.0)], dev_of(dev)].concat()));
            }
            Ok((changed.expired, writes))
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
            let row = [
                dev_of(dev),
                vec![
                    SqlValue::Text(user_id.into()),
                    SqlValue::Blob(key.0),
                    num(last.0),
                ],
            ];
            Ok(((), vec![stmt(PUBLISH, row.concat())]))
        })
        .await
    }

    pub async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError> {
        self.with(|s| Ok((s.core.devices(cid), vec![]))).await
    }

    /// The account `dev` published its key under, if it did.
    pub async fn user_of(&self, dev: DeviceId) -> Result<Option<String>, StoreError> {
        self.with(|s| Ok((s.users.get(&dev).cloned(), vec![])))
            .await
    }
}

fn insert(dev: DeviceId, at: Cursor, id: [u8; 16], item: Vec<u8>, until: Instant) -> SqlStatement {
    let row = [
        at_of(dev, at),
        vec![
            SqlValue::Blob(id.to_vec()),
            SqlValue::Blob(item),
            num(until.0),
        ],
    ];
    stmt(INSERT_ITEM, row.concat())
}

fn stmt(sql: &'static str, params: Vec<SqlValue>) -> SqlStatement {
    SqlStatement { sql, params }
}

/// A u64 as text: SQLite's integers are signed and a JS number is exact only to 2^53.
fn num(n: u64) -> SqlValue {
    SqlValue::Text(n.to_string())
}

fn dev_of(dev: DeviceId) -> Vec<SqlValue> {
    vec![num(dev.cid.0), SqlValue::Integer(i64::from(dev.slot))]
}

fn at_of(dev: DeviceId, cursor: Cursor) -> Vec<SqlValue> {
    [dev_of(dev), vec![num(cursor.0)]].concat()
}

fn bad(column: usize) -> StoreError {
    StoreError::Io(format!(
        "a saved mailbox row has an unreadable column {column}"
    ))
}

fn text(row: &SqlRow, i: usize) -> Result<String, StoreError> {
    match row.get(i) {
        Some(SqlValue::Text(t)) => Ok(t.clone()),
        _ => Err(bad(i)),
    }
}

fn number(row: &SqlRow, i: usize) -> Result<u64, StoreError> {
    text(row, i)?.parse().map_err(|_| bad(i))
}

fn blob(row: &SqlRow, i: usize) -> Result<Vec<u8>, StoreError> {
    match row.get(i) {
        Some(SqlValue::Blob(b)) => Ok(b.clone()),
        _ => Err(bad(i)),
    }
}

fn device(row: &SqlRow) -> Result<DeviceId, StoreError> {
    let slot = match row.get(1) {
        Some(SqlValue::Integer(n)) => u32::try_from(*n).map_err(|_| bad(1))?,
        _ => return Err(bad(1)),
    };
    Ok(DeviceId {
        cid: Cid(number(row, 0)?),
        slot,
    })
}
