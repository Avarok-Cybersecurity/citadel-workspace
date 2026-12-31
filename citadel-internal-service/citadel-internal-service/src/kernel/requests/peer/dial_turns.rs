//! Dials of one contact take turns. Two posted at once displace each other at the server, and
//! neither is answered until its time runs out. The second waits until the first is over, and
//! then finds what that one made.

use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{Mutex as Turns, OwnedMutexGuard};

type Pair = (u64, u64);

/// Who is dialling whom: an account and its contact.
#[derive(Default)]
pub(crate) struct DialTurns {
    pairs: Mutex<HashMap<Pair, Arc<Turns<()>>>>,
}

/// The turn of one dial, over when dropped.
pub(crate) struct Turn {
    _held: OwnedMutexGuard<()>,
}

impl DialTurns {
    /// The turn to dial `pair`, waited for no longer than `at_most`: `None` where the dial before
    /// it goes on, and this one is made all the same.
    pub(crate) async fn take(&self, pair: Pair, at_most: Duration) -> Option<Turn> {
        let turns = {
            let mut pairs = self.pairs.lock();
            // Held by nobody: no dial of it is made or waits.
            pairs.retain(|_, turns| Arc::strong_count(turns) > 1);
            pairs.entry(pair).or_default().clone()
        };
        let held = crate::rt::time::timeout(at_most, turns.lock_owned()).await;
        held.ok().map(|_held| Turn { _held })
    }
}

#[cfg(test)]
#[path = "dial_turns_tests.rs"]
mod tests;
