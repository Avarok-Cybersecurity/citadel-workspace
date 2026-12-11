//! Each of this device's accounts' ML-KEM-768 mailbox key pair: what senders seal to (its public
//! half, published signed by `multipath::mailbox_key`) and what opens it. The secret is this
//! device's alone. It is kept beside the accounts like the pin book (`p2p_kex::pins`), moves
//! with them between the in-page and the installed agent of the same device
//! (`AccountRecordKey::MailboxKey`), and never goes to another device: an added device makes its
//! own when it enrols.
//!
//! One record per account: a version byte and the FIPS 203 secret key, which carries its public
//! key (`citadel_kem_seal::public_key_of`). A record that does not check is refused, never kept.

use crate::kernel::p2p_kex::PeerKeyStore;
use citadel_kem_seal::{keypair, public_key_of, KEYGEN_RANDOM_LEN, SECRET_KEY_LEN};
use std::collections::BTreeMap;
use std::sync::Arc;
use zeroize::Zeroizing;

#[cfg(test)]
mod tests;

/// The layout below; another is refused, never guessed at.
const VERSION: u8 = 1;
const RECORD_LEN: usize = 1 + SECRET_KEY_LEN;
const ENTRY_LEN: usize = 8 + RECORD_LEN;

type Book = BTreeMap<u64, Zeroizing<Vec<u8>>>;

/// The public key a record's secret carries, if the record is one.
pub(crate) fn public_key_of_record(record: &[u8]) -> Result<Vec<u8>, String> {
    match record.split_first() {
        Some((&VERSION, secret)) => public_key_of(secret)
            .map_err(|_| "a mailbox key record whose secret does not check".to_string()),
        Some((version, _)) => Err(format!("a mailbox key record of version {version}")),
        None => Err("an empty mailbox key record".to_string()),
    }
}

/// A new record from 64 random bytes.
fn record_from(randomness: &Zeroizing<[u8; KEYGEN_RANDOM_LEN]>) -> Zeroizing<Vec<u8>> {
    let (_public, secret) = keypair(**randomness);
    let secret = Zeroizing::new(secret);
    let mut record = Zeroizing::new(Vec::with_capacity(RECORD_LEN));
    record.push(VERSION);
    record.extend_from_slice(&secret);
    record
}

fn encode(book: &Book) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(book.len() * ENTRY_LEN);
    for (cid, record) in book {
        bytes.extend_from_slice(&cid.to_be_bytes());
        bytes.extend_from_slice(record);
    }
    bytes
}

fn decode(bytes: &[u8]) -> Result<Book, String> {
    if !bytes.len().is_multiple_of(ENTRY_LEN) {
        return Err("the mailbox key book is not whole records".to_string());
    }
    let mut book = Book::new();
    for entry in bytes.as_chunks::<ENTRY_LEN>().0 {
        let (cid, record) = entry
            .split_first_chunk::<8>()
            .expect("an entry is longer than 8");
        let cid = u64::from_be_bytes(*cid);
        let _public = public_key_of_record(record)?;
        if book.insert(cid, Zeroizing::new(record.to_vec())).is_some() {
            return Err(format!("the mailbox key book holds {cid} twice"));
        }
    }
    Ok(book)
}

/// 64 random bytes from the OS for a new key pair.
pub(crate) fn os_keygen_randomness() -> Result<Zeroizing<[u8; KEYGEN_RANDOM_LEN]>, String> {
    let mut randomness = Zeroizing::new([0u8; KEYGEN_RANDOM_LEN]);
    getrandom::fill(randomness.as_mut()).map_err(|err| format!("no OS randomness: {err}"))?;
    Ok(randomness)
}

impl<T, R: citadel_sdk::prelude::Ratchet> crate::kernel::CitadelWorkspaceService<T, R> {
    /// This agent's mailbox keys, set with its P2P key-exchange identity.
    pub(crate) fn mailbox_keys(&self) -> Result<&Arc<MailboxKeys>, String> {
        self.mailbox_keys.get().ok_or_else(|| {
            "this agent keeps no mailbox keys (CitadelWorkspaceService::p2p_kex_identity)"
                .to_string()
        })
    }
}

/// The book in memory over its store. Every change is saved before it is held, so no key a
/// crash could lose is ever published or opened with; one change runs at a time.
pub struct MailboxKeys {
    book: tokio::sync::Mutex<Book>,
    store: Arc<dyn PeerKeyStore>,
}

impl MailboxKeys {
    /// Loads the saved book. One that does not parse is an error: keys are never dropped.
    pub async fn load(store: Arc<dyn PeerKeyStore>) -> Result<Arc<Self>, String> {
        let book = match store.load().await? {
            Some(bytes) => decode(&Zeroizing::new(bytes))?,
            None => Book::new(),
        };
        Ok(Arc::new(Self {
            book: tokio::sync::Mutex::new(book),
            store,
        }))
    }

    async fn change(&self, cid: u64, record: Option<Zeroizing<Vec<u8>>>) -> Result<(), String> {
        let mut book = self.book.lock().await;
        let mut next = book.clone();
        match record {
            Some(record) => drop(next.insert(cid, record)),
            None => drop(next.remove(&cid)),
        }
        self.store.save(encode(&next)).await?;
        *book = next;
        Ok(())
    }

    /// `cid`'s public key, made from `randomness` and saved first if this device has none.
    pub(crate) async fn public_key_or_create(
        &self,
        cid: u64,
        randomness: impl FnOnce() -> Result<Zeroizing<[u8; KEYGEN_RANDOM_LEN]>, String>,
    ) -> Result<Vec<u8>, String> {
        if let Some(record) = self.record(cid).await {
            return public_key_of_record(&record);
        }
        let record = record_from(&randomness()?);
        let public = public_key_of_record(&record)?;
        self.change(cid, Some(record)).await?;
        Ok(public)
    }

    /// `cid`'s record (version and secret), if this device has one.
    pub(crate) async fn record(&self, cid: u64) -> Option<Zeroizing<Vec<u8>>> {
        self.book.lock().await.get(&cid).cloned()
    }

    /// `cid`'s secret key, what opens what was sealed to its public one.
    pub(crate) async fn secret(&self, cid: u64) -> Option<Zeroizing<Vec<u8>>> {
        self.record(cid)
            .await
            .map(|record| Zeroizing::new(record[1..].to_vec()))
    }

    /// Every account's record, for a handover.
    pub(crate) async fn records(&self) -> Vec<(u64, Zeroizing<Vec<u8>>)> {
        let book = self.book.lock().await;
        book.iter().map(|(cid, r)| (*cid, r.clone())).collect()
    }

    /// Keeps a record handed over from this device's other agent; one that does not check is
    /// refused.
    pub(crate) async fn adopt(&self, cid: u64, record: Zeroizing<Vec<u8>>) -> Result<(), String> {
        let _public = public_key_of_record(&record)?;
        self.change(cid, Some(record)).await
    }

    pub(crate) async fn remove(&self, cid: u64) -> Result<(), String> {
        self.change(cid, None).await
    }
}
