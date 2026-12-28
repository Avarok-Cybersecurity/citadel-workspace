//! Another account than the one here under the same number: a number is made of the user name
//! alone, so two servers' accounts can have one, and a browser that signed in by itself has a
//! signing key of its own. Neither side takes anything of the other's: each keeps what it has,
//! whoever signs in to it. A browser follows its agent to another key only where it has the
//! account as that agent gave it.
//!
//! What is not taken goes from the records before they are weighed, so the rest is taken as if it
//! had not been sent. Sessions also come alone, with nothing to compare, so those are remembered.

use super::known_accounts::key_digest;
use super::marks::{session_in, Digest, Mark};
use super::reach::only_keys;
use super::removals::{Book, RemovedAccounts};
use super::removed_copies::{held_in, of};
use super::same_account::{differs, signing_key, Differs};
use super::side::HandoverSide;
use super::Refusal;
use citadel_internal_service_types::{AccountRecordKey, AccountRecords, LeaseHolder};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};
use std::collections::BTreeSet;

/// Of one the installed agent gave a browser: its number, and its signing key's and mailbox key's
/// digests. With another mailbox key there, this browser's may be the only one that opens what
/// still waits for it at the server.
pub(super) type Given = (u64, Digest, Option<Digest>);

/// Whether the installed agent gave this browser `own`, by its key.
fn was_given<R: Ratchet>(book: &Book, cid: u64, own: &[u8]) -> bool {
    let key = signing_key::<R>(own).ok().flatten();
    let own = key.map(|key| (cid, key_digest(&key)));
    own.is_some_and(|own| book.given.iter().any(|one| (one.0, one.1) == own))
}

/// Its record is written without such a key, so only the loaded account tells it from none.
async fn has_an_unreadable_key<R: Ratchet>(accounts: &PersistenceHandler<R, R>, cid: u64) -> bool {
    let held = accounts.get_cnac_by_cid(cid).await.ok().flatten();
    held.is_some_and(|held| held.p2p_signing_key_is_unreadable())
}

/// The one place that says which records are of another account. What does not read, on either
/// side, is for the import to judge.
async fn others<R: Ratchet>(
    accounts: &PersistenceHandler<R, R>,
    records: &AccountRecords,
    me: LeaseHolder,
    book: &mut Book,
) -> BTreeSet<u64> {
    let mut others = BTreeSet::new();
    let given = |cid: u64, record: &[u8]| -> Option<Given> {
        let key = signing_key::<R>(record).ok().flatten()?;
        let mailbox = held_in(records, AccountRecordKey::MailboxKey { cid });
        Some((cid, key_digest(&key), mailbox.map(key_digest)))
    };
    for record in &records.records {
        let AccountRecordKey::Account { cid } = record.key else {
            continue;
        };
        let own = accounts.stored_account_record(cid).await.ok().flatten();
        let Some(theirs) = &record.bytes else {
            // The agent's was removed. A browser's goes with it only where it is that one.
            let another = |own: Vec<u8>| match me {
                LeaseHolder::InPageAgent => !was_given::<R>(book, cid, &own),
                LeaseHolder::InstalledAgent => book.marks.contains(&(cid, Mark::Account)),
            };
            if own.is_some_and(another) {
                let _new = others.insert(cid);
            }
            continue;
        };
        let how = own.as_ref().map(|own| differs::<R>(own, theirs, me));
        let other = match how {
            Some(Ok(Some(Differs::Server))) => true,
            Some(Ok(Some(Differs::Key))) => {
                let own = own.as_ref().and_then(|own| given(cid, own));
                !own.is_some_and(|own| book.given.contains(&own))
            }
            Some(Ok(None)) if me == LeaseHolder::InPageAgent => {
                has_an_unreadable_key(accounts, cid).await
            }
            Some(Ok(None) | Err(_)) | None => false,
        };
        if other {
            let _new = others.insert(cid);
            continue;
        }
        if let Some(own) = &own {
            book.is_no_other::<R>(cid, own, theirs);
        }
        if me == LeaseHolder::InPageAgent {
            book.given.extend(given(cid, theirs));
        }
    }
    others
}

/// Those of `cids` that this browser has an account of which no installed agent gave it.
async fn held_apart<R: Ratchet>(
    book: &Book,
    accounts: &PersistenceHandler<R, R>,
    cids: Vec<u64>,
) -> BTreeSet<u64> {
    let mut own = BTreeSet::new();
    for cid in cids {
        let held = accounts.stored_account_record(cid).await.ok().flatten();
        if held.is_some_and(|held| !was_given::<R>(book, cid, &held)) {
            let _new = own.insert(cid);
        }
    }
    own
}

impl RemovedAccounts {
    /// Of the numbers the installed agent said it has another account of, those this browser has an
    /// account of that is not one the agent gave it: a given one is a copy the agent is ahead of.
    pub(super) async fn not_given<R: Ratchet>(
        &self,
        accounts: &PersistenceHandler<R, R>,
        told: Vec<u64>,
    ) -> BTreeSet<u64> {
        let book = self.kept().await.unwrap_or_default();
        let own = held_apart::<R>(&book, accounts, told).await;
        let marks = own.iter().map(|cid| (*cid, Mark::Account));
        let kept = self.change(|book| marks.for_each(|mark| book.remember(mark)));
        if let Err(why) = kept.await {
            warn!(target: "citadel", "[HANDOVER] what is left out is not remembered: {why}");
        }
        own
    }

    /// Whether this browser has an account that the installed agent has another of.
    pub(crate) async fn keeps_one_apart<R: Ratchet>(
        &self,
        accounts: &PersistenceHandler<R, R>,
    ) -> Result<bool, String> {
        let book = self.kept().await?;
        let marked = book.marks.iter().filter(|(_, mark)| *mark == Mark::Account);
        let marked = marked.map(|(cid, _)| *cid).collect();
        Ok(!held_apart::<R>(&book, accounts, marked).await.is_empty())
    }

    /// Takes what is of another account out of `records`, and says which numbers those have.
    pub(crate) async fn keep_apart<R: Ratchet>(
        &self,
        accounts: &PersistenceHandler<R, R>,
        records: &mut AccountRecords,
        me: LeaseHolder,
    ) -> BTreeSet<u64> {
        // Not known: every one that differs is another.
        let known = self.kept().await.unwrap_or_else(|why| {
            warn!(target: "citadel", "[HANDOVER] what was left out before is not known: {why}");
            Book::default()
        });
        let mut book = known.clone();
        let others = others(accounts, records, me, &mut book).await;
        let given = |key| records.records.iter().any(|record| record.key == key);
        let sessions: Vec<_> = records.records.iter().filter_map(session_in).collect();
        let (with, alone): (Vec<_>, Vec<_>) = sessions
            .into_iter()
            .partition(|(cid, _)| given(AccountRecordKey::Account { cid: *cid }));
        book.marks
            .retain(|mark| others.contains(&mark.0) || !with.contains(mark));
        let accounts = others.iter().map(|cid| (*cid, Mark::Account));
        // Only the installed agent is given sessions alone.
        let sessions = with.into_iter().filter(|(cid, _)| others.contains(cid));
        let sessions = sessions.filter(|_| me == LeaseHolder::InstalledAgent);
        for mark in accounts.chain(sessions) {
            book.remember(mark);
        }
        if book != known {
            let (marks, given) = (book.marks, book.given);
            let kept = self.change(|book| (book.marks, book.given) = (marks, given));
            if let Err(why) = kept.await {
                warn!(target: "citadel", "[HANDOVER] what is left out is not remembered: {why}");
            }
        }
        let was_known = |cid| known.marks.iter().any(|(one, _)| *one == cid);
        records.records.retain(|record| {
            let Some(cid) = of(record.key) else {
                return true;
            };
            let session = session_in(record);
            let anothers =
                session.is_some_and(|one| alone.contains(&one) && known.marks.contains(&one));
            let stays = !others.contains(&cid) && !anothers;
            // A copy comes every few seconds: said once.
            if !stays && !was_known(cid) {
                warn!(target: "citadel", "[HANDOVER] {:?} is of another account than the one of that number here, and is not taken. Both stay as they are", record.key);
            }
            stays
        });
        for record in &mut records.records {
            if let (AccountRecordKey::FileKeys, Some(bytes)) = (record.key, &mut record.bytes) {
                // Keys that do not read are for the import to refuse.
                if let Ok(kept) = only_keys(bytes, |cid| !others.contains(&cid)) {
                    *bytes = kept;
                }
            }
        }
        others
    }

    /// Whether another account than the one here was sent under that number.
    pub(crate) async fn has_another(&self, cid: u64) -> Result<bool, String> {
        Ok(self.kept().await?.marks.contains(&(cid, Mark::Account)))
    }
}

impl HandoverSide {
    /// After a hand-over that left out versions of `cids`: this agent's are the newest, as where
    /// the import passes one over (side_import.rs).
    pub(crate) async fn stamp_anew(&self, cids: &BTreeSet<u64>) -> Result<(), Refusal> {
        let (mut manifest, stored) = (self.manifest().await?, self.stored().await?);
        for cid in cids {
            manifest.forget(AccountRecordKey::Account { cid: *cid });
        }
        self.note_own_changes(&mut manifest, &stored);
        self.save(&manifest).await
    }
}

#[cfg(test)]
#[path = "other_accounts_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "other_accounts_unseen_tests.rs"]
mod unseen_tests;
