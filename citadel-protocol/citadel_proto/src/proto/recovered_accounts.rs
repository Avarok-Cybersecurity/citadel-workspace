//! Which connections began before their account was recovered. A recovery replaces the bundles of
//! the account's devices, so such a connection is not signed in, and changes neither the account's
//! devices nor its sign-in factors.
//!
//! "Before" is counted, not timed: a clock may read the same for two events (a Worker's stands
//! still while code runs). Every connection takes the next number when it is made, before it has
//! read anything, and a recovery takes the next one when it marks the account, under the
//! account's record lock (`recover::server::on_proof`).
//!
//! The marks are kept in memory: no connection and no session outlives this node.

use citadel_io::time::Instant;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

/// Longer than any connection may take to sign in (`pq_sign_in::presence`), or a request that
/// had already arrived to be answered.
const KEPT: Duration = Duration::from_secs(60 * 60);

static LAST: AtomicU64 = AtomicU64::new(0);

/// A place in the order this node made its connections and recovered its accounts. No two are
/// equal.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct Order(u64);

impl Order {
    pub(crate) fn next() -> Self {
        Self(LAST.fetch_add(1, Ordering::SeqCst) + 1)
    }
}

/// One mark for each account recovered within [`KEPT`].
#[derive(Default)]
pub(crate) struct RecoveredAccounts(HashMap<u64, (Order, Instant)>);

impl RecoveredAccounts {
    /// `cid` is recovered now, in the order's next place. `now` only says when to drop the mark.
    pub(crate) fn mark(&mut self, cid: u64, now: Instant) {
        self.0
            .retain(|_, (_, at)| now.saturating_duration_since(*at) < KEPT);
        let _ = self.0.insert(cid, (Order::next(), now));
    }

    /// Whether a connection made at `began` is from before `cid`'s last recovery.
    pub(crate) fn predates(&self, cid: u64, began: Order) -> bool {
        self.0
            .get(&cid)
            .is_some_and(|(recovered, _)| began < *recovered)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// All at one reading of the clock.
    #[test]
    fn only_the_recovered_accounts_earlier_connections_predate_it() {
        let mut recovered = RecoveredAccounts::default();
        let now = Instant::now();
        let first = Order::next();
        assert!(!recovered.predates(1, first));
        recovered.mark(1, now);
        let second = Order::next();
        assert!(recovered.predates(1, first));
        assert!(!recovered.predates(1, second));
        assert!(!recovered.predates(2, first));
        recovered.mark(1, now);
        assert!(recovered.predates(1, second));
        assert!(!recovered.predates(1, Order::next()));
    }

    #[test]
    fn an_account_has_one_mark_and_it_is_dropped_in_time() {
        let mut recovered = RecoveredAccounts::default();
        let (start, before) = (Instant::now(), Order::next());
        for _ in 0..100 {
            recovered.mark(1, start);
        }
        assert_eq!(recovered.0.len(), 1);
        recovered.mark(2, start + KEPT);
        assert_eq!(recovered.0.len(), 1);
        assert!(!recovered.predates(1, before));
        assert!(recovered.predates(2, before));
    }
}
