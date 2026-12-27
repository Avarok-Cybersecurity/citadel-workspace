//! Whether a copy of an account this agent has no record of, or none that loads, is of the account
//! whose data is here. An account's number says nothing: anybody can write a record under it, and
//! it would have what is stored under that number.

use super::accounts_port::AccountsPort;
use super::ports::{store_error, Stored};
use super::roots_in_record::RootsInRecord;
use super::same_account::drew_its_key_there;
use super::side::HandoverSide;
use super::unsent::AccountValues;
use super::{inbox_kept::InboxValues, Refusal};
use crate::kernel::conversations::store_lifecycle::keeps_any_of;
use crate::kernel::kept_files::accounts::Accounts;
use crate::kernel::kept_messages::give::AGENT;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;
use citadel_user::client_account::ClientNetworkAccount;
use std::collections::BTreeSet;

/// What one kind of record has to say of a copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Word {
    /// It decides alone: the account's signing key is known, or the account is here.
    Decided(bool),
    /// A secret of the account is here, and is, or is not, in the copy.
    Secret(bool),
    /// Something of the account is here that nothing in a copy can be compared with.
    SomethingLeft,
}

/// The one place that says what a copy may be put in the place of.
pub(super) fn is_of_the_account(words: &[Word]) -> bool {
    let decided = words.iter().find_map(|word| match word {
        Word::Decided(same) => Some(*same),
        _ => None,
    });
    decided.unwrap_or_else(|| {
        !words.contains(&Word::Secret(false))
            && (words.contains(&Word::Secret(true)) || !words.contains(&Word::SomethingLeft))
    })
}

pub(super) fn sent(records: &[AccountRecord], key: AccountRecordKey) -> Option<&[u8]> {
    let mut found = records.iter().filter(|record| record.key == key);
    found.find_map(|record| record.bytes.as_deref())
}

impl HandoverSide {
    /// The accounts of which nothing is taken: one that is here and cannot be compared, and each of
    /// `records` that is not of the account whose data is here.
    pub(super) async fn held_unread(
        &self,
        records: &[AccountRecord],
        stored: &Stored,
    ) -> Result<BTreeSet<u64>, Refusal> {
        let absent = |cid: &u64| !stored.contains_key(&AccountRecordKey::Account { cid: *cid });
        let running = self.ports.iter().flat_map(|port| port.signed_in());
        let mut held: BTreeSet<u64> = running.filter(absent).collect();
        let unreadable: BTreeSet<u64> = self
            .ports
            .iter()
            .flat_map(|port| port.unreadable())
            .collect();
        let copies = records.iter().filter_map(|record| match record.key {
            AccountRecordKey::Account { cid } if record.bytes.is_some() => Some(cid),
            _ => None,
        });
        let copies: BTreeSet<u64> = copies.filter(absent).collect();
        held.extend(unreadable.difference(&copies));
        for cid in copies {
            if held.contains(&cid) {
                continue;
            }
            let mut words = Vec::new();
            for port in &self.ports {
                words.extend(port.recognises(cid, records).await?);
            }
            if !is_of_the_account(&words) {
                warn!(target: "citadel", "[HANDOVER] {cid}: the browser's copy is not taken: it cannot be shown to be of the account whose data is on this device. The browser keeps it. To use the account here, sign in to it with its recovery phrase");
                let _new = held.insert(cid);
            }
        }
        Ok(held)
    }
}

impl<R: Ratchet> AccountsPort<R> {
    /// Whether `records` have account `cid` as another agent went on with it: no signing key was ever
    /// drawn for it here, one was there, and the copy has a secret of the account. A key that is
    /// here and does not read is a key.
    pub(super) async fn gave_one_without_a_key(
        &self,
        cid: u64,
        records: &[AccountRecord],
    ) -> Result<bool, Refusal> {
        let account = self.backend.get_cnac_by_cid(cid).await;
        let has_one = |account: &ClientNetworkAccount<R, R>| {
            account.p2p_signing_key().is_some() || account.p2p_signing_key_is_unreadable()
        };
        if (account.map_err(store_error)?).is_none_or(|account| has_one(&account)) {
            return Ok(false);
        }
        if let Some(known) = &self.known {
            let known = known.of(cid).await.map_err(store_error)?;
            if known.is_some_and(|known| known.key.is_some()) {
                return Ok(false);
            }
        }
        let own = self.backend.stored_account_record(cid).await;
        let own = own.map_err(store_error)?;
        let theirs = sent(records, AccountRecordKey::Account { cid });
        let (Some(own), Some(theirs)) = (own, theirs) else {
            return Ok(false);
        };
        if !drew_its_key_there::<R>(&own, theirs)? {
            return Ok(false);
        }
        let incoming = RootsInRecord::<R>::read(cid, theirs.to_vec())?;
        let shares = self.roots.shares_a_root(cid, &incoming, records).await;
        shares.map_err(store_error)
    }

    pub(super) async fn words_for(
        &self,
        cid: u64,
        records: &[AccountRecord],
    ) -> Result<Vec<Word>, Refusal> {
        let registered = self.backend.cid_is_registered(cid).await;
        if registered.map_err(store_error)? {
            return Ok(vec![Word::Decided(false)]);
        }
        let Some(record) = sent(records, AccountRecordKey::Account { cid }) else {
            return Ok(vec![Word::Decided(false)]);
        };
        let incoming = match RootsInRecord::<R>::read(cid, record.to_vec()) {
            Ok(incoming) => incoming,
            Err((_, why)) => {
                warn!(target: "citadel", "[HANDOVER] {cid}: the record does not read: {why}");
                return Ok(vec![Word::Decided(false)]);
            }
        };
        if let Some(known) = &self.known {
            let known = known.of(cid).await.map_err(store_error)?;
            if let Some(key) = known.and_then(|known| known.key) {
                return Ok(vec![Word::Decided(incoming.known().key == Some(key))]);
            }
        }
        let mut words = Vec::new();
        let secret = self.roots.has_the_keys(cid, &incoming, records).await;
        words.extend(secret.map_err(store_error)?.map(Word::Secret));
        let said = keeps_any_of(self.backend.ledger(AGENT).as_ref(), cid).await;
        let waits = self.backend.set_aside(cid).await?.is_some()
            || self.backend.inbox_aside(cid).await?.is_some();
        if waits || said.map_err(store_error)? {
            words.push(Word::SomethingLeft);
        }
        Ok(words)
    }
}

#[cfg(test)]
#[path = "recognised_tests.rs"]
mod tests;
