//! What a workspace-audience exit knows of whom it may serve (docs/plans/vpn/07 §7.10): the
//! accounts it names to its workspace server, and the server's verdict on each. A verdict held
//! stays good until two namings have gone unanswered ([`WorkspaceChecks::good_for`]), so a
//! server briefly away does not cut every tunnel; a first ask waits [`FIRST_ASK_WAITS`] for its verdict. Pure: times are passed in.

pub use crate::kernel::vpn::startup::WorkspaceChecks;
use citadel_sdk::vpn::citadel_vpn::{CloseReason, Verdicts};
use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

/// How long an account's first ask waits for the server's verdict before it is refused.
pub(super) const FIRST_ASK_WAITS: Duration = Duration::from_secs(5);

/// Where an account stands with this exit now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Standing {
    /// The server said it holds Use VPN, recently enough.
    Yes,
    /// The server said it does not; or it does not answer this node about anyone.
    No,
    /// Asked, and the first verdict may still come.
    Waiting,
    /// No verdict good now: never answered in time, or the last is older than it is good for.
    CouldNotCheck,
}

#[derive(Debug, Clone, Copy)]
struct Verdict {
    holds: bool,
    at_ms: u64,
}

/// The accounts named and the verdicts heard.
#[derive(Debug)]
pub(super) struct Held {
    checks: WorkspaceChecks,
    /// Each account named, with when it was first named.
    asked: BTreeMap<u64, u64>,
    verdicts: BTreeMap<u64, Verdict>,
}

fn ms(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

impl Held {
    pub(super) fn new(checks: WorkspaceChecks) -> Self {
        Self {
            checks,
            asked: BTreeMap::new(),
            verdicts: BTreeMap::new(),
        }
    }

    /// Names `cid` from `now_ms`. Whether it is new, so the server must be told.
    pub(super) fn ask(&mut self, cid: u64, now_ms: u64) -> bool {
        match self.asked.contains_key(&cid) {
            true => false,
            false => self.asked.insert(cid, now_ms).is_none(),
        }
    }

    /// The accounts named, as the server is told them.
    pub(super) fn asks(&self) -> Vec<u64> {
        self.asked.keys().copied().collect()
    }

    /// The server's answer, heard at `now_ms`. Only accounts this exit named are kept.
    pub(super) fn heard(&mut self, verdicts: &Verdicts, now_ms: u64) {
        let each: Vec<(u64, bool)> = match verdicts {
            Verdicts::Each(each) => each.iter().map(|(cid, holds)| (*cid, *holds)).collect(),
            Verdicts::NotAdvertised | Verdicts::TooMany { .. } => {
                self.asked.keys().map(|cid| (*cid, false)).collect()
            }
        };
        for (cid, holds) in each {
            if self.asked.contains_key(&cid) {
                let _ = self.verdicts.insert(
                    cid,
                    Verdict {
                        holds,
                        at_ms: now_ms,
                    },
                );
            }
        }
    }

    /// Where `cid` stands at `now_ms`.
    pub(super) fn standing(&self, cid: u64, now_ms: u64) -> Standing {
        if let Some(verdict) = self.verdicts.get(&cid) {
            let age = now_ms.saturating_sub(verdict.at_ms);
            return match (verdict.holds, age <= ms(self.checks.good_for())) {
                (false, _) => Standing::No,
                (true, true) => Standing::Yes,
                (true, false) => Standing::CouldNotCheck,
            };
        }
        match self.asked.get(&cid) {
            Some(at) if now_ms.saturating_sub(*at) < ms(FIRST_ASK_WAITS) => Standing::Waiting,
            _ => Standing::CouldNotCheck,
        }
    }

    /// The accounts that may use the exit at `now_ms`.
    pub(super) fn users(&self, now_ms: u64) -> BTreeSet<u64> {
        self.asked
            .keys()
            .copied()
            .filter(|cid| self.standing(*cid, now_ms) == Standing::Yes)
            .collect()
    }

    pub(super) fn checks(&self) -> WorkspaceChecks {
        self.checks
    }

    /// `cid`'s channel ended: it is no longer named, so the list stays to those who ask now.
    pub(super) fn forget(&mut self, cid: u64) {
        let _ = self.asked.remove(&cid);
        let _ = self.verdicts.remove(&cid);
    }

    /// What changes for the exit's clients at `now_ms`: each served one that may not be any more
    /// is ended with its reason, and each known one outside that may is joined again. One still
    /// waiting for its first verdict is left as it is.
    pub(super) fn recheck(&self, served: &[u64], outside: &[u64], now_ms: u64) -> Recheck {
        let end = served
            .iter()
            .filter_map(|cid| match self.standing(*cid, now_ms) {
                Standing::No => Some((*cid, CloseReason::NotForYou)),
                Standing::CouldNotCheck => Some((*cid, CloseReason::CouldNotCheck)),
                Standing::Yes | Standing::Waiting => None,
            })
            .collect();
        let readmit = outside
            .iter()
            .copied()
            .filter(|cid| self.standing(*cid, now_ms) == Standing::Yes)
            .collect();
        Recheck { end, readmit }
    }
}

/// What a recheck changes.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Recheck {
    pub(super) end: Vec<(u64, CloseReason)>,
    pub(super) readmit: Vec<u64>,
}

#[cfg(test)]
#[path = "held_tests.rs"]
mod tests;
