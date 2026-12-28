//! Which connection has shown it has which account, and how: in memory, for as long as the
//! connection and the account last. Being attached to a session, claiming one, naming an account
//! or its page's address shows nothing.

use super::begins::{Changes, Showing};
use super::statement::{holds, DRAWN};
use citadel_internal_service_types::{AccountCopySignature, AccountProofChallenge};
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use uuid::Uuid;

/// How an account was shown, the weakest first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Earned {
    /// A signature with the account's key, which every copy of the account holds.
    Copy,
    /// The token an earlier join with a secret earned.
    Token,
    /// A secret the caller gave, accepted by the server or compared with the one it accepted.
    Secret,
}

/// What a connection may ask of an account.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Level {
    /// What a copy holds already: copies, and giving back what a browser kept.
    HasCopy,
    /// What hands out or adds a secret no copy holds.
    SignedIn,
}

impl Earned {
    fn level(self) -> Level {
        match self {
            Self::Copy => Level::HasCopy,
            Self::Token | Self::Secret => Level::SignedIn,
        }
    }
}

const NUMBER_LASTS_MS: u64 = 60_000;
/// Answers with a signature that does not hold, before a connection is given no more numbers.
const WRONG_ANSWERS: u32 = 8;

#[derive(Default)]
struct Shown {
    accounts: HashMap<u64, Earned>,
    /// Those whose key the connection holds, whatever else it showed them by.
    copies: HashSet<u64>,
    /// Those whose account here is another than the connection's (others.rs).
    others: HashSet<u64>,
    number: Option<(Vec<u8>, u64)>,
    wrong: u32,
    /// The identity was opened with its passphrase here.
    identity: bool,
}

pub(crate) struct AccountProofs {
    /// Drawn at the start; `None` where the system gave no randomness, and then nobody is asked.
    run: Option<[u8; DRAWN]>,
    open: Mutex<HashMap<Uuid, Shown>>,
    pub(super) changes: Changes,
}

impl Default for AccountProofs {
    fn default() -> Self {
        Self {
            run: drawn(),
            open: Mutex::default(),
            changes: Changes::default(),
        }
    }
}

fn drawn() -> Option<[u8; DRAWN]> {
    let mut drawn = [0; DRAWN];
    getrandom::fill(&mut drawn).is_ok().then_some(drawn)
}

impl AccountProofs {
    /// Keeps what `connection` shows until the returned entry is dropped with it.
    pub(crate) fn admit(self: &Arc<Self>, connection: Uuid) -> ProofEntry {
        self.open.lock().insert(connection, Shown::default());
        ProofEntry {
            proofs: self.clone(),
            connection,
        }
    }

    /// What it was shown by before stays when that was more. For `Showing::earned`.
    pub(super) fn earned(&self, connection: Uuid, cid: u64, by: Earned) {
        if let Some(shown) = self.open.lock().get_mut(&connection) {
            let held = shown.accounts.entry(cid).or_insert(by);
            *held = by.max(*held);
            if by == Earned::Copy {
                let _new = shown.copies.insert(cid);
                let _was = shown.others.remove(&cid);
            }
        }
    }

    pub(crate) fn may(&self, connection: Uuid, cid: u64, level: Level) -> bool {
        let open = self.open.lock();
        let earned = open.get(&connection).and_then(|s| s.accounts.get(&cid));
        earned.is_some_and(|earned| earned.level() >= level)
    }

    /// Whether `connection` holds the account's key: a secret says who asks, and not that what they
    /// have under that number is of this account.
    pub(crate) fn has_a_copy(&self, connection: Uuid, cid: u64) -> bool {
        let open = self.open.lock();
        open.get(&connection)
            .is_some_and(|s| s.copies.contains(&cid))
    }

    /// Every account `connection` has shown, in order.
    pub(crate) fn accounts(&self, connection: Uuid) -> Vec<u64> {
        let open = self.open.lock();
        let mut cids: Vec<u64> = open
            .get(&connection)
            .map(|shown| shown.accounts.keys().copied().collect())
            .unwrap_or_default();
        cids.sort_unstable();
        cids
    }

    /// The account was signed out or removed: whoever comes for it next shows it again.
    pub(crate) fn forget(&self, cid: u64) {
        for shown in self.open.lock().values_mut() {
            let _gone = shown.accounts.remove(&cid);
            let _copy = shown.copies.remove(&cid);
            let _other = shown.others.remove(&cid);
        }
    }

    pub(crate) fn identity_opened(&self, connection: Uuid) {
        if let Some(shown) = self.open.lock().get_mut(&connection) {
            shown.identity = true;
        }
    }

    pub(crate) fn identity_locked(&self) {
        for shown in self.open.lock().values_mut() {
            shown.identity = false;
        }
    }

    pub(crate) fn opened_the_identity(&self, connection: Uuid) -> bool {
        let open = self.open.lock();
        open.get(&connection).is_some_and(|shown| shown.identity)
    }

    /// A number for `connection` to have signed, instead of the one it had.
    pub(crate) fn ask(
        &self,
        connection: Uuid,
        now_ms: u64,
    ) -> Result<AccountProofChallenge, &'static str> {
        let (run, number) = self
            .run
            .zip(drawn())
            .ok_or("the system gave no randomness")?;
        let mut open = self.open.lock();
        let shown = open
            .get_mut(&connection)
            .ok_or("this connection is closed")?;
        if shown.wrong >= WRONG_ANSWERS {
            return Err("too many signatures on this connection did not hold");
        }
        shown.number = Some((number.to_vec(), now_ms));
        Ok(AccountProofChallenge {
            run: run.to_vec(),
            number: number.to_vec(),
            connection,
        })
    }

    /// The number `connection` was given, which is spent by this.
    pub(crate) fn spend(
        &self,
        connection: Uuid,
        now_ms: u64,
    ) -> Result<AccountProofChallenge, &'static str> {
        const NONE: &str = "ask for a number first: one is good for one answer, for a minute";
        let mut open = self.open.lock();
        let number = open.get_mut(&connection).and_then(|s| s.number.take());
        let (number, given_ms) = number.ok_or(NONE)?;
        let run = self.run.ok_or(NONE)?;
        if now_ms.abs_diff(given_ms) > NUMBER_LASTS_MS {
            return Err(NONE);
        }
        Ok(AccountProofChallenge {
            run: run.to_vec(),
            number,
            connection,
        })
    }

    /// Checks each signature over `spent` against the account's key as this agent has it. One of
    /// an account it has no key for shows nothing, and is no wrong answer: a browser may hold more
    /// than this agent does.
    pub(crate) fn check(
        &self,
        spent: &AccountProofChallenge,
        shown: &[AccountCopySignature],
        keys: &HashMap<u64, Vec<u8>>,
        showing: &Showing,
    ) {
        let mut seen = HashSet::new();
        for one in shown.iter().filter(|one| seen.insert(one.cid)) {
            let Some(key) = keys.get(&one.cid) else {
                continue;
            };
            match holds(key, spent, one.cid, &one.signature) {
                true => showing.earned(spent.connection, one.cid, Earned::Copy),
                false => {
                    if let Some(shown) = self.open.lock().get_mut(&spent.connection) {
                        shown.wrong += 1;
                        let _new = shown.others.insert(one.cid);
                    }
                }
            }
        }
    }
}

/// What a connection has shown, dropped with it.
pub(crate) struct ProofEntry {
    proofs: Arc<AccountProofs>,
    connection: Uuid,
}

impl Drop for ProofEntry {
    fn drop(&mut self) {
        let _gone = self.proofs.open.lock().remove(&self.connection);
    }
}

#[path = "others.rs"]
mod others;

#[cfg(test)]
#[path = "ledger_tests.rs"]
mod tests;
