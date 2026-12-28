//! The accounts deleted while the installed agent was away. The browser's agent keeps a note of
//! each until the installed one needs it no more; the installed agent keeps which account, under
//! which key, it removed for one, so that an older copy in another browser does not bring it back.

use super::known_accounts::key_digest;
use super::marks::Mark;
use super::other_accounts::Given;
use super::removal_note::lasts;
use super::unsent_apart::unsent_in;
use crate::kernel::p2p_kex::pins::{record_store_for, PeerKeyStore};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, LeaseHolder, RemovalNote, SettledRemoval,
    UnsentApart,
};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{BackendType, PersistenceHandler, Ratchet};
use parking_lot::Mutex as Now;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::{Arc, OnceLock};
use tokio::sync::Mutex;
use uuid::Uuid;

const VERSION: u8 = 1;
/// The oldest note goes when there are more.
const AT_MOST: usize = 64;
/// Answers waiting for the page's next copy, of every connection together.
const ANSWERS: usize = 4 * AT_MOST;

#[derive(Serialize, Deserialize, Clone, Default, PartialEq, Eq)]
pub(super) struct Book {
    /// In the order they were made.
    notes: Vec<RemovalNote>,
    /// By the account and the digest of its key, when it was removed.
    removed: BTreeMap<(u64, [u8; 32]), u64>,
    /// Of accounts that are others than the ones here (other_accounts.rs).
    pub(super) marks: Vec<(u64, Mark)>,
    /// The accounts a browser was given by the installed agent.
    pub(super) given: BTreeSet<Given>,
}

/// One for each store: a standby and a running agent hold the store's lock in turn, each with its
/// own, so neither has read what the other changes later.
#[derive(Default)]
pub(crate) struct RemovedAccounts {
    store: OnceLock<Arc<dyn PeerKeyStore>>,
    book: Mutex<Option<Book>>,
    settled: Now<VecDeque<(Uuid, SettledRemoval)>>,
}

impl RemovedAccounts {
    pub(crate) fn open(&self, backend: &BackendType) -> Result<(), String> {
        let (file, temp) = ("removed-accounts.bin", "removed-accounts.bin.tmp");
        let store = record_store_for(backend, "removed-accounts", file, temp)?;
        let _first = self.store.set(store);
        Ok(())
    }

    fn store(&self) -> Result<&Arc<dyn PeerKeyStore>, String> {
        let closed = || "the list of removed accounts is not open".to_string();
        self.store.get().ok_or_else(closed)
    }

    async fn read(&self, held: &mut Option<Book>) -> Result<Book, String> {
        if let Some(book) = held {
            return Ok(book.clone());
        }
        let book = match self.store()?.load().await? {
            None => Book::default(),
            Some(bytes) if bytes.first() == Some(&VERSION) => {
                let read = bincode2::deserialize::<(u8, Book)>(&bytes);
                read.map_err(|why| format!("the list of removed accounts does not read: {why}"))?
                    .1
            }
            Some(_) => return Err("the list of removed accounts is in another form".into()),
        };
        *held = Some(book.clone());
        Ok(book)
    }

    pub(super) async fn change(&self, change: impl FnOnce(&mut Book)) -> Result<(), String> {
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

    pub(crate) async fn note(&self, note: RemovalNote) -> Result<(), String> {
        self.change(|book| {
            book.notes.push(note);
            let more = book.notes.len().saturating_sub(AT_MOST);
            drop(book.notes.drain(..more));
        })
        .await
    }

    /// The notes for the installed agent.
    async fn notes(&self, now_ms: u64) -> Result<Vec<RemovalNote>, String> {
        self.change(|book| book.notes.retain(|note| lasts(note, now_ms)))
            .await?;
        let mut held = self.book.lock().await;
        Ok(self.read(&mut held).await?.notes)
    }

    /// The installed agent needs these no more.
    async fn settled(&self, settled: &[SettledRemoval]) -> Result<(), String> {
        let of = |note: &RemovalNote| SettledRemoval {
            cid: note.cid,
            made_at_ms: note.made_at_ms,
        };
        self.change(|book| book.notes.retain(|note| !settled.contains(&of(note))))
            .await
    }

    /// The browser's agent takes in a copy, which says what the installed one needs no more. An
    /// account it still has a note of is not taken from it. The answer: what it has to send of the
    /// accounts it keeps a version of its own of.
    pub(crate) async fn hears<R: Ratchet>(
        &self,
        accounts: &PersistenceHandler<R, R>,
        request: &mut InternalServiceRequest,
    ) -> Vec<UnsentApart> {
        let InternalServiceRequest::ImportAccountRecords { records, .. } = request else {
            return Vec::new();
        };
        if let Err(why) = self
            .settled(records.settled.as_deref().unwrap_or(&[]))
            .await
        {
            warn!(target: "citadel", "[HANDOVER] the notes of deleted accounts are kept: {why}");
        }
        self.leave_out::<R>(records).await;
        let me = LeaseHolder::InPageAgent;
        let told = records.another.take().unwrap_or_default();
        let mut others = self.keep_apart(accounts, records, me).await;
        others.extend(self.not_given(accounts, told).await);
        unsent_in(accounts, &others).await
    }

    /// The browser's agent gives its accounts, and its notes with them.
    pub(crate) async fn tells(&self, answer: &mut InternalServiceResponse, now_ms: u64) {
        let InternalServiceResponse::AccountRecordsExported(given) = answer else {
            return;
        };
        match self.notes(now_ms).await {
            Ok(notes) => given.records.removed = Some(notes),
            Err(why) => {
                warn!(target: "citadel", "[HANDOVER] the notes of deleted accounts are not sent: {why}")
            }
        }
    }

    /// Account `cid` under `public_key` is about to be removed for a note.
    pub(crate) async fn removes(
        &self,
        cid: u64,
        public_key: &[u8],
        now_ms: u64,
    ) -> Result<(), String> {
        let key = (cid, key_digest(public_key));
        self.change(|book| {
            let _before = book.removed.insert(key, now_ms);
        })
        .await
    }

    /// Whether account `cid` was removed here for a note, or deleted here and noted: the one under
    /// `public_key`, or without it any of that number.
    pub(crate) async fn ended(&self, cid: u64, public_key: Option<&[u8]>) -> Result<bool, String> {
        let asked = public_key.map(key_digest);
        let is = |one: u64, key: &[u8; 32]| one == cid && asked.is_none_or(|asked| asked == *key);
        let mut held = self.book.lock().await;
        let book = self.read(&mut held).await?;
        let mut noted = book.notes.iter();
        Ok(book.removed.keys().any(|(one, key)| is(*one, key))
            || noted.any(|note| is(note.cid, &key_digest(&note.public_key))))
    }

    pub(super) async fn kept(&self) -> Result<Book, String> {
        let mut held = self.book.lock().await;
        self.read(&mut held).await
    }

    /// Whether an account of that number was removed for a note, under any key.
    pub(crate) async fn knows(&self, cid: u64) -> Result<bool, String> {
        let mut held = self.book.lock().await;
        let book = self.read(&mut held).await?;
        Ok(book.removed.keys().any(|(one, _)| *one == cid))
    }

    /// Told to `connection` with each copy it asks for (`told`), which its browser takes in.
    pub(crate) fn answer(&self, connection: Uuid, settled: SettledRemoval) {
        let mut answers = self.settled.lock();
        answers.push_back((connection, settled));
        let more = answers.len().saturating_sub(ANSWERS);
        drop(answers.drain(..more));
    }

    pub(crate) fn told(&self, connection: Uuid) -> Vec<SettledRemoval> {
        let answers = self.settled.lock();
        let its = answers.iter().filter(|(one, _)| *one == connection);
        its.map(|(_, settled)| *settled).collect()
    }
}

#[cfg(test)]
#[path = "removals_tests.rs"]
mod tests;
