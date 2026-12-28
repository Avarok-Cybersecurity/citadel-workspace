//! Stores where something happens in the middle of another window's work.
use citadel_app_data::fs::{Kv, KvPage, MemKv};
use std::future::Future;
use std::io::{ErrorKind, Result};
use std::pin::Pin;
use std::sync::{Arc, Mutex};

type Work = Pin<Box<dyn Future<Output = ()> + Send>>;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Call {
    Set,
    Delete,
    List,
}

struct Waiting {
    call: Call,
    of: &'static str,
    after: usize,
    work: Work,
}

/// Runs `work` once, right before the call `after` others like it on a key with `of` in it.
#[derive(Clone)]
pub struct Meanwhile {
    kv: MemKv,
    waiting: Arc<Mutex<Option<Waiting>>>,
}

impl Meanwhile {
    pub fn new(
        kv: &MemKv,
        (call, of, after): (Call, &'static str, usize),
        work: impl Future<Output = ()> + Send + 'static,
    ) -> Meanwhile {
        let work = Box::pin(work);
        Meanwhile {
            kv: kv.clone(),
            waiting: Arc::new(Mutex::new(Some(Waiting {
                call,
                of,
                after,
                work,
            }))),
        }
    }

    pub fn happened(&self) -> bool {
        self.waiting.lock().unwrap().is_none()
    }

    async fn before(&self, call: Call, key: &str) {
        let now = {
            let mut waiting = self.waiting.lock().unwrap();
            match &mut *waiting {
                Some(w) if w.call == call && key.contains(w.of) && w.after > 0 => {
                    w.after -= 1;
                    None
                }
                Some(w) if w.call == call && key.contains(w.of) => waiting.take(),
                _ => None,
            }
        };
        if let Some(now) = now {
            now.work.await;
        }
    }
}

impl Kv for Meanwhile {
    async fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        self.kv.get(key).await
    }
    async fn set(&self, key: &str, value: Vec<u8>) -> Result<()> {
        self.before(Call::Set, key).await;
        self.kv.set(key, value).await
    }
    async fn delete(&self, key: &str) -> Result<()> {
        self.before(Call::Delete, key).await;
        self.kv.delete(key).await
    }
    async fn list(&self, prefix: &str, cursor: Option<String>) -> Result<KvPage> {
        self.before(Call::List, prefix).await;
        self.kv.list(prefix, cursor).await
    }
}

/// A store with no room for keys that have `of` in them.
#[derive(Clone)]
pub struct Full {
    pub kv: MemKv,
    pub of: &'static str,
}

impl Kv for Full {
    async fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        self.kv.get(key).await
    }
    async fn set(&self, key: &str, value: Vec<u8>) -> Result<()> {
        if key.contains(self.of) {
            return Err(ErrorKind::StorageFull.into());
        }
        self.kv.set(key, value).await
    }
    async fn delete(&self, key: &str) -> Result<()> {
        self.kv.delete(key).await
    }
    async fn list(&self, prefix: &str, cursor: Option<String>) -> Result<KvPage> {
        self.kv.list(prefix, cursor).await
    }
}
