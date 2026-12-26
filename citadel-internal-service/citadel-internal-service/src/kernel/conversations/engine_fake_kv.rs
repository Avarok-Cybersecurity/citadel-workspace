//! The conversation store's LocalDB in its tests (engine_fake.rs): a map that yields, and that
//! a test can hold every write of.

use super::kv::{ConversationKv, KvResult, MemoryKv, Written};
use futures::future::BoxFuture;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// MemoryKv that yields to the scheduler on every call, so concurrent writers
/// genuinely interleave at each await -- which is what the lock must survive.
#[derive(Default)]
pub(crate) struct YieldingKv(pub MemoryKv, pub AtomicBool, pub Writes);

/// Held by a test, keeps every write through a [`YieldingKv`] waiting.
pub(crate) type Writes = Arc<tokio::sync::Mutex<()>>;

impl ConversationKv for YieldingKv {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        Box::pin(async move {
            tokio::task::yield_now().await;
            if self.1.load(Ordering::SeqCst) {
                return Err("the disk is unwell".to_string());
            }
            self.0.get(key).await
        })
    }
    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move {
            tokio::task::yield_now().await;
            drop(self.2.lock().await);
            self.0.set(key, value).await
        })
    }
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move { self.0.delete(key).await })
    }
    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        Box::pin(async move { self.0.keys().await })
    }
    fn change(&self, changes: Vec<Written>) -> BoxFuture<'_, KvResult<()>> {
        Box::pin(async move {
            tokio::task::yield_now().await;
            drop(self.2.lock().await);
            self.0.change(changes).await
        })
    }
}
