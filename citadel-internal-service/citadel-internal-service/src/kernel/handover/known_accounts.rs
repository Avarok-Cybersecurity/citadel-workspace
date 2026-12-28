//! What this agent remembers of each account beside its record, against the day the record does not
//! read: a digest of its public signing key, and its server. Only read from the agent's own
//! accounts; no request and no record another agent sends writes it. It goes with the account.

use crate::kernel::p2p_kex::pins::{record_store_for, PeerKeyStore};
use citadel_sdk::prelude::BackendType;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use tokio::sync::Mutex;

const VERSION: u8 = 1;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Known {
    pub key: Option<[u8; 32]>,
    /// Compared with nothing yet.
    pub server: Option<String>,
}

type Book = BTreeMap<u64, Known>;

pub(super) fn key_digest(public: &[u8]) -> [u8; 32] {
    Sha256::digest(public).into()
}

#[derive(Default)]
pub(crate) struct KnownAccounts {
    store: OnceLock<Arc<dyn PeerKeyStore>>,
    book: Mutex<Option<Book>>,
}

impl KnownAccounts {
    pub(crate) fn open(&self, backend: &BackendType) -> Result<(), String> {
        let (file, temp) = ("known-accounts.bin", "known-accounts.bin.tmp");
        let store = record_store_for(backend, "known-accounts", file, temp)?;
        let _first = self.store.set(store);
        Ok(())
    }

    fn store(&self) -> Result<&Arc<dyn PeerKeyStore>, String> {
        let closed = || "what is known of the accounts is not open".to_string();
        self.store.get().ok_or_else(closed)
    }

    async fn read(&self, held: &mut Option<Book>) -> Result<Book, String> {
        if let Some(book) = held {
            return Ok(book.clone());
        }
        let book = match self.store()?.load().await? {
            None => Book::new(),
            Some(bytes) if bytes.first() == Some(&VERSION) => {
                let read = bincode2::deserialize::<(u8, Book)>(&bytes);
                read.map_err(|why| format!("what is known of the accounts does not read: {why}"))?
                    .1
            }
            Some(_) => return Err("what is known of the accounts is in another form".into()),
        };
        *held = Some(book.clone());
        Ok(book)
    }

    async fn change(&self, change: impl FnOnce(&mut Book)) -> Result<(), String> {
        let mut held = self.book.lock().await;
        let before = self.read(&mut held).await?;
        let mut after = before.clone();
        change(&mut after);
        if after != before {
            let bytes = bincode2::serialize(&(VERSION, &after)).map_err(|why| why.to_string())?;
            self.store()?.save(bytes).await?;
            *held = Some(after);
        }
        Ok(())
    }

    /// What was known and the account no longer says stays known.
    pub(super) async fn note(&self, cid: u64, now: Known) -> Result<(), String> {
        self.change(|book| {
            let known = book.entry(cid).or_default();
            known.key = now.key.or(known.key);
            known.server = now.server.or(known.server.take());
        })
        .await
    }

    pub(super) async fn of(&self, cid: u64) -> Result<Option<Known>, String> {
        let mut held = self.book.lock().await;
        Ok(self.read(&mut held).await?.remove(&cid))
    }

    /// The account was removed from this device.
    pub(crate) async fn forget(&self, cid: u64) -> Result<(), String> {
        self.change(|book| drop(book.remove(&cid))).await
    }
}
