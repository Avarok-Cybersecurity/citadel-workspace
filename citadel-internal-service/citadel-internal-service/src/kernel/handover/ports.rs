//! Where each kind of record is read and written, behind one seam, so the handover rules (side.rs)
//! run unchanged over either agent's live kernel and the in-page agent's store-only standby.

use super::inbox_kept::adopt_keeping_inbox;
use super::manifest::{digest, RecordDigest};
pub(crate) use super::single_port::{BoxFuture, SinglePort};
use super::unreadable::{readable, AccountRead};
use super::unsent::adopt_keeping_unsent;
use super::unsent_superseded::{keep_unsent_of, outbound_rows};
use super::Refusal;
use crate::kernel::conversations::{store_lifecycle::forget_account, Engine};
use crate::kernel::files::AgentFiles;
use crate::kernel::ilm::rising::exclusive;
use crate::kernel::kept_files::accounts::Accounts;
use crate::kernel::kept_files::removal::{self, received_by};
use crate::kernel::kept_messages::give::AGENT;
use crate::kernel::mailbox_keys::MailboxKeys;
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecordKey, HandoverRefusal, LeaseHolder};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{CNACMetadata, PersistenceHandler, Ratchet};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use zeroize::Zeroizing;

pub(crate) type Stored = BTreeMap<AccountRecordKey, Vec<u8>>;

pub(crate) fn store_error(err: impl std::fmt::Display) -> Refusal {
    (HandoverRefusal::Store, err.to_string())
}

#[async_trait]
pub(crate) trait RecordPort: Send + Sync {
    fn owns(&self, key: AccountRecordKey) -> bool;
    /// Every record of this port's kinds, as stored now.
    async fn stored(&self) -> Result<Stored, Refusal>;
    /// Writes (`Some`) or removes (`None`) one record, and says what is stored for it after.
    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal>;
    /// `key` is absent here but was not removed: it was held in memory and this process restarted,
    /// or it cannot be read now (unreadable.rs). The other agent's copy stays.
    fn absent_but_not_removed(&self, _key: AccountRecordKey) -> bool {
        false
    }
    /// The accounts here may be behind what another agent did with them.
    async fn may_be_behind(&self) -> Result<(), Refusal> {
        Ok(())
    }
    /// `bytes`, the other agent's copy of `key`, is older than this one's and is not written.
    async fn superseded(&self, _key: AccountRecordKey, _bytes: Vec<u8>) -> Result<(), Refusal> {
        Ok(())
    }
}

/// An agent's own accounts are its personal ones; an impersonal account is a server's record of
/// a client, which an agent never holds as its own.
pub(crate) fn accounts_of_this_device(held: &[CNACMetadata]) -> Vec<u64> {
    held.iter()
        .filter(|account| account.is_personal)
        .map(|account| account.cid)
        .collect()
}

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
    /// The accounts the last read of the store could not read (unreadable.rs).
    pub unreadable: parking_lot::Mutex<BTreeSet<u64>>,
}

impl<R: Ratchet> AccountsPort<R> {
    async fn remove(&self, cid: u64) -> Result<(), String> {
        let received = received_by(self.backend.ledger(cid).as_ref(), self.me).await?;
        let removed = self.backend.delete_cnac_by_cid(cid).await;
        removed.map_err(|e| e.into_string())?;
        let kept = self.backend.ledger(AGENT);
        match &self.conversations {
            Some(conversations) => conversations.forget(kept.as_ref(), cid).await?,
            None => forget_account(kept.as_ref(), cid).await?,
        }
        if let Some(files) = &self.files {
            removal::remove(files.as_ref(), received).await;
        }
        Ok(())
    }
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
        let (stored, unreadable) = readable(reads);
        *self.unreadable.lock() = unreadable;
        Ok(stored)
    }

    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::Account { cid } if self.unreadable.lock().contains(&cid))
    }

    /// What the superseded record still had to send is queued here (unsent_superseded.rs).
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
        let theirs = outbound_rows::<R>(cid, bytes)?;
        let added = exclusive(cid, keep_unsent_of(&self.backend, cid, theirs)).await?;
        if added > 0 {
            warn!(target: "citadel", "[HANDOVER] {cid}: {added} unsent message(s) kept from a superseded record");
        }
        Ok(())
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

/// Each account's mailbox key pair (kernel/mailbox_keys). A record that does not check is
/// refused, and a removed account's pair goes with it.
pub(crate) struct MailboxKeysPort(pub Arc<MailboxKeys>);

#[async_trait]
impl RecordPort for MailboxKeysPort {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::MailboxKey { .. })
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok(self
            .0
            .records()
            .await
            .into_iter()
            .map(|(cid, record)| (AccountRecordKey::MailboxKey { cid }, record.to_vec()))
            .collect())
    }

    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let AccountRecordKey::MailboxKey { cid } = key else {
            return Err(store_error("not a mailbox key record"));
        };
        match bytes {
            Some(bytes) => self.0.adopt(cid, Zeroizing::new(bytes)).await,
            None => self.0.remove(cid).await,
        }
        .map_err(store_error)?;
        Ok(digest(
            self.0.record(cid).await.as_deref().map(Vec::as_slice),
        ))
    }
}

#[cfg(test)]
#[path = "ports_tests.rs"]
mod tests;
