//! Where each kind of record is read and written, behind one seam, so the handover rules
//! (side.rs) run unchanged over the installed agent's live kernel, the in-page agent's, and the
//! in-page agent's store-only standby.

use super::manifest::{digest, RecordDigest};
use super::unsent::UnsentRows;
use super::Refusal;
use crate::kernel::mailbox_keys::MailboxKeys;
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecordKey, HandoverRefusal};
use citadel_sdk::prelude::{CNACMetadata, PersistenceHandler, Ratchet};
use std::collections::BTreeMap;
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
    /// The accounts here may be behind what another agent did with them.
    async fn may_be_behind(&self) -> Result<(), Refusal> {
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
    /// Kept beside the record's own: this agent ran the account.
    Kept,
    /// Gone with the rest: this store only follows the other agent's.
    Replaced,
}

/// The SDK's account files, through the account manager's backend.
pub(crate) struct AccountsPort<R: Ratchet>(pub PersistenceHandler<R, R>, pub Unsent);

#[async_trait]
impl<R: Ratchet> RecordPort for AccountsPort<R> {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::Account { .. })
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        let mut stored = Stored::new();
        let held = self
            .0
            .get_clients_metadata(None)
            .await
            .map_err(store_error)?;
        for cid in accounts_of_this_device(&held) {
            let read = self.0.stored_account_record(cid);
            if let Some(bytes) = crate::kernel::ilm::rising::exclusive(cid, read)
                .await
                .map_err(store_error)?
            {
                let _none = stored.insert(AccountRecordKey::Account { cid }, bytes);
            }
        }
        Ok(stored)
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
                // counter write lands between reading what is unsent and putting it back.
                let replace = async {
                    let unsent = match self.1 {
                        Unsent::Kept => Some(UnsentRows::of(&self.0, cid).await?),
                        Unsent::Replaced => None,
                    };
                    let adopted = self
                        .0
                        .adopt_account_record(bytes)
                        .await
                        .map_err(store_error)?;
                    if adopted != cid {
                        return Err(store_error("an account record filed under another CID"));
                    }
                    if let Some(rows) = unsent {
                        rows.put_back(&self.0, cid).await?;
                    }
                    Ok(())
                };
                crate::kernel::ilm::rising::exclusive(cid, replace).await?;
                let now = self
                    .0
                    .stored_account_record(cid)
                    .await
                    .map_err(store_error)?;
                Ok(digest(now.as_deref()))
            }
            None => {
                if self.0.cid_is_registered(cid).await.map_err(store_error)? {
                    let delete = self.0.delete_cnac_by_cid(cid);
                    crate::kernel::ilm::rising::exclusive(cid, delete)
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

/// A port for one agent-wide record, read and written through two functions.
pub(crate) struct SinglePort<Load, Save> {
    pub key: AccountRecordKey,
    pub load: Load,
    pub save: Save,
}

pub(crate) type BoxFuture<'a, T> =
    std::pin::Pin<Box<dyn std::future::Future<Output = T> + Send + 'a>>;

#[async_trait]
impl<Load, Save> RecordPort for SinglePort<Load, Save>
where
    Load: Fn() -> BoxFuture<'static, Result<Option<Vec<u8>>, Refusal>> + Send + Sync,
    Save: Fn(Vec<u8>) -> BoxFuture<'static, Result<(), Refusal>> + Send + Sync,
{
    fn owns(&self, key: AccountRecordKey) -> bool {
        key == self.key
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        Ok((self.load)()
            .await?
            .map(|bytes| (self.key, bytes))
            .into_iter()
            .collect())
    }

    /// An agent-wide record is replaced, never removed: an agent that held one keeps it.
    async fn write(
        &self,
        _key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        if let Some(bytes) = bytes {
            (self.save)(bytes).await?;
        }
        Ok(digest((self.load)().await?.as_deref()))
    }
}

#[cfg(test)]
#[path = "ports_tests.rs"]
mod tests;
