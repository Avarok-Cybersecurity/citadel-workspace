//! What is remembered of the accounts that are others than the ones here (other_accounts.rs).

use super::known_accounts::key_digest;
use super::removals::Book;
use super::same_account::with_the_same_key;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey};
use citadel_sdk::prelude::Ratchet;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The number with the most marks loses its oldest when there are more.
const AT_MOST: usize = 256;
/// The oldest of a number's sessions goes when there are more.
const SESSIONS_AT_MOST: usize = 8;

pub(super) type Digest = [u8; 32];

/// What is remembered of what another agent sent under a number.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Mark {
    Account,
    Session(Digest),
}

pub(super) fn session_in(record: &AccountRecord) -> Option<(u64, Mark)> {
    match (record.key, &record.bytes) {
        (AccountRecordKey::KeptSession { cid }, Some(bytes)) => {
            Some((cid, Mark::Session(key_digest(bytes))))
        }
        _ => None,
    }
}

impl Book {
    pub(super) fn remember(&mut self, mark: (u64, Mark)) {
        if self.marks.contains(&mark) {
            return;
        }
        self.marks.push(mark);
        let is_session = |one: &(u64, Mark)| one.0 == mark.0 && one.1 != Mark::Account;
        if self.marks.iter().filter(|one| is_session(one)).count() > SESSIONS_AT_MOST {
            self.forget_first(is_session);
        }
        if self.marks.len() > AT_MOST {
            let mut count = BTreeMap::<u64, usize>::new();
            for (cid, _) in &self.marks {
                *count.entry(*cid).or_default() += 1;
            }
            let most = count.into_iter().max_by_key(|(_, marks)| *marks);
            self.forget_first(|one| most.is_some_and(|(cid, _)| cid == one.0));
        }
    }

    fn forget_first(&mut self, is: impl Fn(&(u64, Mark)) -> bool) {
        if let Some(at) = self.marks.iter().position(is) {
            let _oldest = self.marks.remove(at);
        }
    }

    /// `theirs` is about to be weighed against `own` as a version of the same account.
    pub(super) fn is_no_other<R: Ratchet>(&mut self, cid: u64, own: &[u8], theirs: &[u8]) {
        if with_the_same_key::<R>(own, theirs).unwrap_or(false) {
            self.marks.retain(|mark| *mark != (cid, Mark::Account));
        }
    }
}

#[cfg(test)]
#[path = "marks_tests.rs"]
mod tests;
