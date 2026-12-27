//! Where each kind of record is read and written, behind one seam, so the handover rules (side.rs)
//! run unchanged over either agent's live kernel and the in-page agent's store-only standby.

use super::manifest::{digest, RecordDigest};
use super::recognised::{sent, Word};
pub(crate) use super::single_port::{BoxFuture, SinglePort};
use super::vault_drop::Copy;
use super::Refusal;
use crate::kernel::mailbox_keys::MailboxKeys;
use async_trait::async_trait;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey, HandoverRefusal};
use citadel_sdk::prelude::CNACMetadata;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use zeroize::Zeroizing;

pub(crate) type Stored = BTreeMap<AccountRecordKey, Vec<u8>>;

pub(crate) fn store_error(err: impl std::fmt::Display) -> Refusal {
    (HandoverRefusal::Store, err.to_string())
}

/// One stored record's digest as this agent reads it, and as an agent of version 0.15.39 does.
pub(crate) struct Digests {
    pub here: RecordDigest,
    pub in_0_15_39: RecordDigest,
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
    /// `write`, of a record this agent had none of when that was decided: refused if it has one now.
    async fn write_new(
        &self,
        key: AccountRecordKey,
        bytes: Vec<u8>,
    ) -> Result<RecordDigest, Refusal> {
        self.write(key, Some(bytes)).await
    }
    /// A newer record that is not taken, from one who has the account.
    async fn passed_over(&self, _key: AccountRecordKey, _bytes: &[u8]) -> Result<(), Refusal> {
        Ok(())
    }
    /// The accounts with a session here, whatever the store has of them.
    fn signed_in(&self) -> BTreeSet<u64> {
        BTreeSet::new()
    }
    /// What this port has of `cid`, which has no record here that reads, that says whether `records`
    /// are of the same account (recognised.rs).
    async fn recognises(
        &self,
        _cid: u64,
        _records: &[AccountRecord],
    ) -> Result<Vec<Word>, Refusal> {
        Ok(Vec::new())
    }
    /// `key` is absent here but was not removed: it was held in memory and this process restarted,
    /// or it cannot be read now (unreadable.rs). The other agent's copy stays.
    fn absent_but_not_removed(&self, _key: AccountRecordKey) -> bool {
        false
    }
    /// The accounts here may be behind what another agent did with them.
    async fn may_be_behind(&self) -> Result<(), Refusal> {
        Ok(())
    }
    /// The accounts whose records are read here.
    async fn accounts(&self) -> Result<Vec<u64>, Refusal> {
        Ok(Vec::new())
    }
    /// The accounts the last read could not read, which are left out of what is sent.
    fn unreadable(&self) -> BTreeSet<u64> {
        BTreeSet::new()
    }
    /// Why this agent keeps its own `key` rather than take `bytes`; `None` to take them.
    async fn keeps_own(&self, _key: AccountRecordKey, _bytes: &[u8]) -> Option<String> {
        None
    }
    /// Whether `own` and `theirs` are records of one account (same_account.rs).
    fn same_account(&self, _own: &[u8], _theirs: &[u8]) -> Result<bool, Refusal> {
        Err(store_error("no accounts are compared here"))
    }
    /// Whether account `cid`, which has no signing key here, was given to who sends `records`
    /// (roots_kept.rs).
    async fn gave_it(&self, _cid: u64, _records: &[AccountRecord]) -> Result<bool, Refusal> {
        Ok(false)
    }
    /// Whether both hold the account's signing key (same_account.rs).
    fn same_key(&self, _own: &[u8], _theirs: &[u8]) -> bool {
        false
    }
    /// `bytes`, another agent's `key`, shows that this agent's own secret of that kind left it.
    async fn gave_away(&self, _key: AccountRecordKey, _bytes: &[u8]) -> Result<bool, Refusal> {
        Ok(true)
    }
    /// The installed agent is about to send its records; `vault_left`: its vault has been sent or
    /// received since its last renewal. The accounts to leave out and why, `None` from a port
    /// that has no part in it.
    async fn before_lending(
        &self,
        _vault_left: bool,
    ) -> Result<Option<BTreeMap<u64, String>>, Refusal> {
        Ok(None)
    }
    /// The digests of the page values stored here; `None` where there are none, or from another port.
    async fn page_value_digests(&self) -> Result<Option<Digests>, Refusal> {
        Ok(None)
    }
    /// A mirror has been taken in. Whether this browser has no vault after it.
    async fn taken_in(&self, _copy: &Copy) -> Result<bool, Refusal> {
        Ok(false)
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

    async fn recognises(&self, cid: u64, records: &[AccountRecord]) -> Result<Vec<Word>, Refusal> {
        let Some(own) = self.0.record(cid).await else {
            return Ok(Vec::new());
        };
        // As digests: comparing the keys themselves takes as long as they agree.
        let theirs = sent(records, AccountRecordKey::MailboxKey { cid });
        let same = theirs.is_some_and(|theirs| digest(Some(theirs)) == digest(Some(&own)));
        Ok(vec![Word::Secret(same)])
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
