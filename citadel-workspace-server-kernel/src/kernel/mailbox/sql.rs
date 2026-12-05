//! The mailbox kept in a host's SQL storage (a Durable Object's SQLite), so it outlives the
//! object's eviction: `StoredMailbox` over these rows. Each operation's rows are written in one
//! transaction.

use super::rows::{DeviceRow, ItemRow, MailboxRows, RowChange, Rows};
use super::stored::StoredMailbox;
use citadel_multipath::path::DeviceKey;
use citadel_multipath::server::Quota;
use citadel_multipath::{Cid, Cursor, DeviceId, Instant};
use citadel_sdk::prelude::{SqlHost, SqlRow, SqlStatement, SqlValue};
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
const FORGET: &str = "DELETE FROM mailbox_device WHERE cid = ? AND slot = ?";
const DELETE_AT: &str = "DELETE FROM mailbox_item WHERE cid = ? AND slot = ? AND cursor = ?";

pub struct SqlRows(Arc<dyn SqlHost>);

pub type SqlMailbox = StoredMailbox<SqlRows>;

impl StoredMailbox<SqlRows> {
    pub fn new(host: Arc<dyn SqlHost>, quota: Quota) -> Self {
        Self::over(SqlRows(host), quota)
    }
}

#[async_trait::async_trait]
impl MailboxRows for SqlRows {
    async fn load(&self) -> Result<Rows, String> {
        let mut statements: Vec<SqlStatement> =
            SCHEMA.iter().map(|sql| stmt(sql, vec![])).collect();
        statements.push(stmt(DEVICES, vec![]));
        statements.push(stmt(ITEMS, vec![]));
        let mut rows = self.0.execute(statements).await?;
        let (items, devices) = (
            rows.pop().unwrap_or_default(),
            rows.pop().unwrap_or_default(),
        );
        let items = items.iter().map(item).collect::<Result<_, _>>()?;
        let devices = devices.iter().map(device_row).collect::<Result<_, _>>()?;
        Ok(Rows { devices, items })
    }

    async fn apply(&self, changes: Vec<RowChange>) -> Result<(), String> {
        self.0
            .execute(changes.into_iter().map(statement).collect())
            .await
            .map(|_| ())
    }
}

fn statement(change: RowChange) -> SqlStatement {
    match change {
        RowChange::Device(row) => {
            let mut params = dev_of(row.dev);
            params.extend([
                SqlValue::Text(row.user_id),
                SqlValue::Blob(row.key.0),
                num(row.last.0),
            ]);
            stmt(PUBLISH, params)
        }
        RowChange::Item(row) => {
            let mut params = at_of(row.dev, row.at);
            params.extend([
                SqlValue::Blob(row.id.to_vec()),
                SqlValue::Blob(row.held),
                num(row.expires_at.0),
            ]);
            stmt(INSERT_ITEM, params)
        }
        RowChange::Last { dev, at } => stmt(SET_LAST, [vec![num(at.0)], dev_of(dev)].concat()),
        RowChange::Remove { dev, at } => stmt(DELETE_AT, at_of(dev, at)),
        RowChange::Forget(dev) => stmt(FORGET, dev_of(dev)),
    }
}

fn device_row(row: &SqlRow) -> Result<DeviceRow, String> {
    Ok(DeviceRow {
        dev: device(row)?,
        user_id: text(row, 2)?,
        key: DeviceKey(blob(row, 3)?),
        last: Cursor(number(row, 4)?),
    })
}

fn item(row: &SqlRow) -> Result<ItemRow, String> {
    Ok(ItemRow {
        dev: device(row)?,
        at: Cursor(number(row, 2)?),
        // Not selected: the held item carries its own id.
        id: [0; 16],
        held: blob(row, 3)?,
        expires_at: Instant(number(row, 4)?),
    })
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

fn bad(column: usize) -> String {
    format!("a saved mailbox row has an unreadable column {column}")
}

fn text(row: &SqlRow, i: usize) -> Result<String, String> {
    match row.get(i) {
        Some(SqlValue::Text(t)) => Ok(t.clone()),
        _ => Err(bad(i)),
    }
}

fn number(row: &SqlRow, i: usize) -> Result<u64, String> {
    text(row, i)?.parse().map_err(|_| bad(i))
}

fn blob(row: &SqlRow, i: usize) -> Result<Vec<u8>, String> {
    match row.get(i) {
        Some(SqlValue::Blob(b)) => Ok(b.clone()),
        _ => Err(bad(i)),
    }
}

fn device(row: &SqlRow) -> Result<DeviceId, String> {
    let slot = match row.get(1) {
        Some(SqlValue::Integer(n)) => u32::try_from(*n).map_err(|_| bad(1))?,
        _ => return Err(bad(1)),
    };
    Ok(DeviceId {
        cid: Cid(number(row, 0)?),
        slot,
    })
}
