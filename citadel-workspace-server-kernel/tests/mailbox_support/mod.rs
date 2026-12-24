//! What the mailbox tests share: a native SQL host (SQLite, the engine a Durable Object's
//! storage runs, so the store's statements run as the object will run them), sealed envelopes,
//! and a mailbox host that records what it was told.
#![allow(dead_code)]

use async_trait::async_trait;
use citadel_multipath::path::{Batch, Deposit, DeviceKey};
pub use citadel_multipath::server::Quota;
use citadel_multipath::server::{Conversation, Expired, StoreError};
use citadel_multipath::wire::{Header, Kind, SealedEnvelope};
use citadel_multipath::{Cid, Cursor, DeviceId, Instant, MessageId, Seq};
use citadel_sdk::prelude::StackedRatchet;
use citadel_sdk::prelude::{SqlHost, SqlRow, SqlStatement, SqlValue, StorageQuota};
use citadel_workspace_server_kernel::kernel::mailbox::native::NativeMailbox;
use citadel_workspace_server_kernel::kernel::mailbox::{CatchUp, MailboxHost};
use citadel_workspace_server_kernel::kernel::server_identity::ServerIdentity;
use citadel_workspace_server_kernel::kernel::transaction::BackendTransactionManager;
use rusqlite::types::{Value, ValueRef};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::sync::Mutex;

/// Test values: roomy except where a case sets its own.
pub const QUOTA: Quota = Quota {
    device_items: 100,
    device_bytes: 1 << 20,
    total_items: 1_000,
    total_bytes: 1 << 24,
};

pub fn dev(cid: u64) -> DeviceId {
    DeviceId {
        cid: Cid(cid),
        device: [0; 16],
    }
}

pub mod identities;

/// `dev`'s mailbox key, certified by its account's identity: no other device has it.
pub fn key(dev: DeviceId) -> DeviceKey {
    identities::certified(dev)
}

/// An envelope from `from` to `to`; its body is opaque here, as it is to the server.
pub fn env(from: DeviceId, to: DeviceId, n: u8) -> SealedEnvelope {
    SealedEnvelope {
        header: Header {
            id: MessageId([n; 16]),
            from_device: from,
            to_device: to,
            seq: Seq(u64::from(n)),
            kind: Kind::Data,
            ttl: None,
        },
        ct: vec![n; 8],
    }
}

/// In-memory SQLite. `fail_writes` makes every batch that changes a row fail, as a host whose
/// storage refused the write would.
pub struct Sqlite {
    conn: Mutex<rusqlite::Connection>,
    pub fail_writes: AtomicBool,
}

impl Sqlite {
    pub fn new() -> Self {
        let conn = rusqlite::Connection::open_in_memory().expect("open in-memory sqlite");
        Self {
            conn: Mutex::new(conn),
            fail_writes: AtomicBool::new(false),
        }
    }

    /// Rows of `sql`, for a test that reads what was saved.
    pub fn count(&self, sql: &str) -> i64 {
        self.conn
            .lock()
            .unwrap()
            .query_row(sql, [], |r| r.get(0))
            .expect("count")
    }
}

fn bind(value: &SqlValue) -> Value {
    match value {
        SqlValue::Null => Value::Null,
        SqlValue::Integer(n) => Value::Integer(*n),
        SqlValue::Text(s) => Value::Text(s.clone()),
        SqlValue::Blob(b) => Value::Blob(b.clone()),
    }
}

fn read(value: ValueRef<'_>) -> SqlValue {
    match value {
        ValueRef::Null => SqlValue::Null,
        ValueRef::Integer(n) => SqlValue::Integer(n),
        ValueRef::Real(f) => SqlValue::Text(f.to_string()),
        ValueRef::Text(t) => SqlValue::Text(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => SqlValue::Blob(b.to_vec()),
    }
}

#[async_trait]
impl SqlHost for Sqlite {
    async fn execute(&self, statements: Vec<SqlStatement>) -> Result<Vec<Vec<SqlRow>>, String> {
        let writes = statements
            .iter()
            .any(|s| !s.sql.starts_with("SELECT") && !s.sql.starts_with("CREATE"));
        if writes && self.fail_writes.load(Ordering::SeqCst) {
            return Err("the test host refuses writes".into());
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for s in &statements {
            let mut prepared = tx.prepare(s.sql).map_err(|e| e.to_string())?;
            let width = prepared.column_count();
            let params = rusqlite::params_from_iter(s.params.iter().map(bind));
            let mut rows = prepared.query(params).map_err(|e| e.to_string())?;
            let mut got = Vec::new();
            while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                got.push((0..width).map(|i| read(row.get_ref_unwrap(i))).collect());
            }
            out.push(got);
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(out)
    }

    fn storage_quota(&self) -> Result<StorageQuota, String> {
        Ok(StorageQuota::Unlimited)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Told {
    Deposited(DeviceId, Cursor, Conversation),
    Acked(DeviceId, Cursor),
}

/// The identity every running server has (`acme.example`): what signs each catch-up.
pub fn server_identity() -> Arc<ServerIdentity> {
    Arc::new(common::workspace_turn_test_utils::test_server_identity())
}

/// The native mailbox, recording what the kernel tells its host about deposits and acks, and
/// every catch-up it was handed whole.
pub struct Recording {
    pub store: NativeMailbox,
    pub told: Mutex<Vec<Told>>,
    pub catch_ups: Mutex<Vec<CatchUp>>,
}

impl Recording {
    pub fn new(quota: Quota) -> Self {
        Self {
            store: NativeMailbox::new(
                Arc::new(BackendTransactionManager::<StackedRatchet>::new()),
                quota,
            ),
            told: Mutex::new(Vec::new()),
            catch_ups: Mutex::new(Vec::new()),
        }
    }

    pub fn told(&self) -> Vec<Told> {
        self.told.lock().unwrap().clone()
    }
}

#[async_trait]
impl MailboxHost for Recording {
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
    async fn publish(&self, user: &str, dev: DeviceId, key: DeviceKey) -> Result<(), StoreError> {
        self.store.publish(user, dev, key).await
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
        let told = Told::Deposited(c.to, c.up_to, c.conversation);
        self.told.lock().unwrap().push(told);
        self.catch_ups.lock().unwrap().push(c);
    }
    async fn acked(&self, dev: DeviceId, up_to: Cursor) {
        self.told.lock().unwrap().push(Told::Acked(dev, up_to));
    }
}
