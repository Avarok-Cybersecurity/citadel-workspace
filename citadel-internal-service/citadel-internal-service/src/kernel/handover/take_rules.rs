//! What the installed agent takes of a browser's records, decided before any is written: a page is
//! not proof that the accounts in it are this person's. Nothing here replaces an identity, takes an
//! account's removal, or changes an account the agent never stopped running.

use super::books::{add_pins, add_standings};
use super::manifest::{digest, RecordDigest};
use super::ports::{store_error, Stored};
use super::side::accounts_among;
use super::Refusal;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, HandoverRefusal, HandoverRefusalDetail, WriterLease,
};
use std::collections::{BTreeMap, BTreeSet};

/// A refusal with what the page is told beside its reason.
#[derive(Debug)]
pub(crate) struct Refused {
    pub refusal: Refusal,
    pub detail: Option<HandoverRefusalDetail>,
}

impl Refused {
    pub(crate) fn about(detail: HandoverRefusalDetail, message: impl Into<String>) -> Self {
        Self {
            refusal: (HandoverRefusal::Store, message.into()),
            detail: Some(detail),
        }
    }

    /// `why`, naming the record.
    pub(crate) fn of(key: AccountRecordKey, (reason, why): Refusal) -> Self {
        (reason, format!("{key:?}: {why}")).into()
    }
}

impl From<Refusal> for Refused {
    fn from(refusal: Refusal) -> Self {
        Self {
            refusal,
            detail: None,
        }
    }
}

/// What the installed agent knows as the records arrive.
pub(crate) struct Here<'a> {
    pub stored: &'a Stored,
    /// Accounts it has and cannot read now, which nothing can be compared with.
    pub unreadable: &'a BTreeSet<u64>,
    /// The accounts the asker has shown it has: before, or by the records themselves.
    pub shown: &'a BTreeSet<u64>,
    /// What it changed or ended since any copy was made (side_take.rs `wrote_since`).
    pub wrote: &'a BTreeSet<AccountRecordKey>,
    pub lease: Option<WriterLease>,
    pub now_ms: u64,
}

impl Here<'_> {
    /// Whether another agent may have gone on with the accounts: this one's lease ran out, or it
    /// followed another's. What this one wrote after that all the same is in `wrote`.
    fn stopped_writing(&self) -> bool {
        self.lease.is_some_and(|held| {
            held.holder != citadel_internal_service_types::LeaseHolder::InstalledAgent
                || held.expires_at_ms <= self.now_ms
        })
    }

    fn has(&self, cid: u64) -> bool {
        self.stored.contains_key(&AccountRecordKey::Account { cid })
    }

    /// Whether the asker may change what is of every account at once.
    fn all_shown(&self) -> bool {
        accounts_among(self.stored)
            .chain(self.unreadable.iter().copied())
            .all(|cid| self.shown.contains(&cid))
    }
}

#[derive(Debug, Default)]
pub(crate) struct Taking {
    pub write: Vec<AccountRecord>,
    /// The digests of the books as they were sent: what is kept of this agent's makes its own book
    /// another one, which the next copy sends back.
    pub sent: BTreeMap<AccountRecordKey, RecordDigest>,
    /// Newer there, and not taken: this agent's own is stamped again, so it is the newest.
    pub keep: Vec<AccountRecord>,
    /// The accounts in `keep` that this agent has and cannot read.
    pub unreadable: Vec<u64>,
}

/// Whether two records are of the same account at the same server, signed in to the same way.
type Same<'a> = dyn Fn(u64, &[u8], &[u8]) -> Result<bool, Refusal> + 'a;

/// `newer`: the incoming records newer than this agent's, in import order.
pub(crate) fn taking(
    here: &Here,
    newer: &[&AccountRecord],
    same: &Same,
) -> Result<Taking, Refused> {
    let mut taking = Taking::default();
    let mut taken = BTreeSet::new();
    for record in newer {
        let AccountRecordKey::Account { cid } = record.key else {
            continue;
        };
        match may_take(here, cid, record.bytes.as_deref(), same)? {
            true => {
                let _new = taken.insert(cid);
            }
            false if here.unreadable.contains(&cid) => taking.unreadable.push(cid),
            false => {}
        }
    }
    for record in newer {
        let own = here.stored.get(&record.key).map(Vec::as_slice);
        let theirs = record.bytes.as_deref();
        let take = match record.key {
            AccountRecordKey::Account { cid } => taken.contains(&cid),
            AccountRecordKey::MailboxKey { cid } => {
                let lacks = here.has(cid) && own.is_none() && here.shown.contains(&cid);
                theirs.is_some() && (taken.contains(&cid) || lacks)
            }
            // With the account, or where it has no session here. The server judges the credential
            // in it, so one that comes alone shows nothing and needs nothing shown: a page gives
            // it back to an agent that restarted. A removal says that no restart brings the
            // session back, which nobody judges.
            AccountRecordKey::KeptSession { cid } => {
                let judged = theirs.is_some() || here.shown.contains(&cid);
                let ended = own.is_none() && here.wrote.contains(&record.key);
                !ended && (taken.contains(&cid) || here.has(cid) && own.is_none() && judged)
            }
            AccountRecordKey::Identity => takes_identity(own, theirs)? && here.all_shown(),
            AccountRecordKey::PageValues => here.all_shown() && !here.wrote.contains(&record.key),
            // Added before anything is compared (side_import.rs `add_keys`).
            AccountRecordKey::RevfsVault | AccountRecordKey::FileKeys => continue,
            AccountRecordKey::PeerPins | AccountRecordKey::DeviceStandings => {
                let Some(theirs) = theirs else { continue };
                let add = match record.key {
                    AccountRecordKey::PeerPins => add_pins,
                    _ => add_standings,
                };
                let bytes = add(own, theirs, &taken).map_err(store_error)?;
                let _first = taking.sent.insert(record.key, digest(Some(theirs)));
                taking.write.push(AccountRecord {
                    bytes: Some(bytes),
                    ..(*record).clone()
                });
                continue;
            }
        };
        match take {
            true => taking.write.push((*record).clone()),
            // Its end is what the next copy says.
            false if own.is_none() && here.wrote.contains(&record.key) => {}
            false => taking.keep.push((*record).clone()),
        }
    }
    Ok(taking)
}

fn may_take(here: &Here, cid: u64, theirs: Option<&[u8]>, same: &Same) -> Result<bool, Refused> {
    let Some(theirs) = theirs else {
        return Ok(false);
    };
    if here.unreadable.contains(&cid) {
        return Ok(false);
    }
    let wrote = here.wrote.contains(&AccountRecordKey::Account { cid });
    let Some(own) = here.stored.get(&AccountRecordKey::Account { cid }) else {
        return Ok(!wrote);
    };
    if own == theirs {
        return Ok(true);
    }
    if !here.stopped_writing() {
        return Ok(false);
    }
    // Refused whole rather than passed over: the other record may be the only one with that key.
    match same(cid, own, theirs)? {
        true => Ok(!wrote),
        false => Err(Refused::about(
            HandoverRefusalDetail::AccountDiffers,
            format!("account {cid} here has another signing key, server or sign-in"),
        )),
    }
}

fn takes_identity(own: Option<&[u8]>, theirs: Option<&[u8]>) -> Result<bool, Refused> {
    let (Some(own), Some(theirs)) = (own, theirs) else {
        return Ok(own.is_none() && theirs.is_some());
    };
    match crate::kernel::identity::record::same_identity(own, theirs) {
        true => Ok(false),
        false => Err(Refused::about(
            HandoverRefusalDetail::AnotherIdentity,
            "the browser's accounts belong to another identity than this agent's",
        )),
    }
}

#[cfg(test)]
#[path = "take_rules_tests.rs"]
mod tests;
