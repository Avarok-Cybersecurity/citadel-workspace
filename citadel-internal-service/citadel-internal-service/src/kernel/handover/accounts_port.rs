//! The SDK's account files, as one side of a handover reads, takes and removes them.

use super::inbox_kept::adopt_keeping_inbox;
use super::known_accounts::KnownAccounts;
use super::manifest::{digest, RecordDigest};
use super::ports::{accounts_of_this_device, store_error, RecordPort, Stored};
use super::recognised::Word;
use super::roots_in_record::RootsInRecord;
use super::roots_port::RootsPort;
use super::set_by::{SetBy, Version};
use super::unreadable::{readable, AccountRead};
use super::unsent::adopt_keeping_unsent;
use super::unsent_superseded::{keep_unsent_of, outbound_rows};
use super::Refusal;
use crate::kernel::conversations::Engine;
use crate::kernel::files::AgentFiles;
use crate::kernel::ilm::rising::exclusive;
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey, LeaseHolder};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};
use std::collections::BTreeSet;
use std::sync::Arc;

/// What becomes of the messages an account still had to send here when a record of it is taken.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Unsent {
    /// Kept beside the record's own, with what waited for a window (inbox_kept.rs): this agent
    /// ran the account.
    Kept,
    /// Gone with the rest: this store only follows the other agent's.
    Replaced,
}

/// The SDK's account files, through the account manager's backend. The files an account received
/// go with it, from the agent `me`, when that keeps any.
pub(crate) struct AccountsPort<R: Ratchet> {
    pub backend: PersistenceHandler<R, R>,
    pub me: LeaseHolder,
    pub files: Option<Arc<dyn AgentFiles>>,
    pub unsent: Unsent,
    /// The running agent's conversations, whose look-over of an account is stopped before the
    /// account's go; a standby runs none.
    pub conversations: Option<Arc<Engine>>,
    /// This agent's recovery roots, which a record never takes the place of.
    pub roots: Arc<RootsPort>,
    /// The accounts the last read of the store could not read (unreadable.rs).
    pub unreadable: parking_lot::Mutex<BTreeSet<u64>>,
    /// The accounts whose own version stays here, each already named in the log for it.
    pub said: parking_lot::Mutex<BTreeSet<u64>>,
    /// Where another version of an account is kept; a browser keeps none.
    pub set_by: Option<Arc<SetBy>>,
    /// What is remembered of each account beside its record; by the installed agent only.
    pub known: Option<Arc<KnownAccounts>>,
}

#[async_trait]
impl<R: Ratchet> RecordPort for AccountsPort<R> {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::Account { .. })
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        let held = self
            .backend
            .get_clients_metadata(None)
            .await
            .map_err(store_error)?;
        let own: Vec<u64> = accounts_of_this_device(&held);
        let mut reads: Vec<AccountRead> = Vec::new();
        for account in held.iter().filter(|account| own.contains(&account.cid)) {
            let read = self.backend.stored_account_record(account.cid);
            let read = exclusive(account.cid, read)
                .await
                .map_err(|e| e.into_string());
            reads.push((account.cid, account.username.clone(), read));
        }
        let (stored, mut unreadable) = readable(reads);
        let not_loaded = self.backend.accounts_not_loaded().await;
        unreadable.extend(not_loaded.map_err(store_error)?);
        *self.unreadable.lock() = unreadable;
        self.note(&stored).await;
        Ok(stored)
    }

    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::Account { cid } if self.unreadable.lock().contains(&cid))
    }

    async fn accounts(&self) -> Result<Vec<u64>, Refusal> {
        let held = self.backend.get_clients_metadata(None).await;
        Ok(accounts_of_this_device(&held.map_err(store_error)?))
    }

    async fn recognises(&self, cid: u64, records: &[AccountRecord]) -> Result<Vec<Word>, Refusal> {
        self.words_for(cid, records).await
    }

    fn unreadable(&self) -> BTreeSet<u64> {
        self.unreadable.lock().clone()
    }

    async fn keeps_own(&self, key: AccountRecordKey, bytes: &[u8]) -> Option<String> {
        let AccountRecordKey::Account { cid } = key else {
            return None;
        };
        match RootsInRecord::<R>::read(cid, bytes.to_vec()) {
            Ok(incoming) => match self.roots.keeps_own(cid, &incoming.entries).await {
                Some(why) => Some(why),
                None => self.keeps_what_only_it_has(cid, &incoming).await,
            },
            Err((_, why)) => Some(format!("the incoming record does not read: {why}")),
        }
    }

    fn same_account(&self, own: &[u8], theirs: &[u8]) -> Result<bool, Refusal> {
        super::same_account::same_account::<R>(own, theirs)
    }

    async fn gave_it(&self, cid: u64, records: &[AccountRecord]) -> Result<bool, Refusal> {
        self.gave_one_without_a_key(cid, records).await
    }

    fn same_key(&self, own: &[u8], theirs: &[u8]) -> bool {
        super::same_account::with_the_same_key::<R>(own, theirs).unwrap_or(false)
    }

    /// What the superseded record still had to send is queued here (unsent_superseded.rs), and a
    /// recovery root only it had is added.
    async fn superseded(&self, key: AccountRecordKey, bytes: Vec<u8>) -> Result<(), Refusal> {
        let AccountRecordKey::Account { cid } = key else {
            return Ok(());
        };
        if self.unsent == Unsent::Replaced
            || !self
                .backend
                .cid_is_registered(cid)
                .await
                .map_err(store_error)?
        {
            return Ok(());
        }
        let incoming = RootsInRecord::<R>::read(cid, bytes.clone())?;
        self.roots
            .add_roots_of(cid, &incoming.entries)
            .await
            .map_err(store_error)?;
        let theirs = outbound_rows::<R>(cid, bytes)?;
        let added = exclusive(cid, keep_unsent_of(&self.backend, cid, theirs)).await?;
        if added > 0 {
            warn!(target: "citadel", "[HANDOVER] {cid}: {added} unsent message(s) kept from a superseded record");
        }
        Ok(())
    }

    /// Newer than this agent's, and not taken: it is running the account.
    async fn passed_over(&self, key: AccountRecordKey, bytes: &[u8]) -> Result<(), Refusal> {
        match key {
            AccountRecordKey::Account { cid } => self.merge_beside(cid, bytes).await,
            _ => Ok(()),
        }
    }

    async fn write_new(
        &self,
        key: AccountRecordKey,
        bytes: Vec<u8>,
    ) -> Result<RecordDigest, Refusal> {
        let AccountRecordKey::Account { cid } = key else {
            return Err(store_error("not an account record"));
        };
        self.insert(cid, bytes).await
    }

    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let AccountRecordKey::Account { cid } = key else {
            return Err(store_error("not an account record"));
        };
        match bytes {
            Some(bytes) => {
                let theirs = digest(Some(&bytes));
                let incoming = RootsInRecord::<R>::read(cid, bytes)?;
                self.roots
                    .keep_own(cid, &incoming.entries)
                    .await
                    .map_err(store_error)?;
                if self.me == LeaseHolder::InstalledAgent {
                    self.keep_own_word(cid, &incoming).await?;
                    let own = self.backend.stored_account_record(cid).await;
                    let own = own.map_err(store_error)?;
                    if let Some(own) = own.filter(|own| digest(Some(own)) != theirs) {
                        self.set_by(cid, Version::Replaced, &own).await?;
                        incoming.add_what_a_person_made(cid, &RootsInRecord::read(cid, own)?);
                    }
                }
                let bytes = incoming.written()?;
                // The record carries the account's message counters (its LocalDB values): no
                // counter write lands while the queue is set aside, replaced and put back.
                let replace = async {
                    match self.unsent {
                        Unsent::Kept => {
                            let adopt = adopt_keeping_unsent(&self.backend, cid, bytes);
                            adopt_keeping_inbox(&self.backend, cid, adopt).await
                        }
                        Unsent::Replaced => self
                            .backend
                            .adopt_account_record(bytes)
                            .await
                            .map_err(store_error),
                    }
                };
                let adopted = exclusive(cid, replace).await?;
                if adopted != cid {
                    return Err(store_error("an account record filed under another CID"));
                }
                let now = self
                    .backend
                    .stored_account_record(cid)
                    .await
                    .map_err(store_error)?;
                Ok(digest(now.as_deref()))
            }
            None => {
                let held = self.backend.cid_is_registered(cid).await;
                if held.map_err(store_error)? {
                    exclusive(cid, self.remove(cid))
                        .await
                        .map_err(store_error)?;
                }
                Ok(None)
            }
        }
    }
}
