//! One sign-in or sign-out at a time for an app session's account. Without it an account being
//! signed out for a session that ended could be the one a new session is signing in to, and the
//! new session would be cut with it.

use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::OwnedMutexGuard;

/// An open waits this long for its turn and is then refused, for the app to try again. The pages
/// give an open 30 s (`hostNetTimeoutMs`) and a sign-in takes up to 20 s of them.
pub(crate) const OPEN_WAITS: Duration = Duration::from_secs(10);

/// The install and the canonical server: with the member's identity they make the account
/// (rules.rs `app_handle`), so two members of one identity take turns as well.
type Account = (String, String);

#[derive(Default)]
pub(crate) struct AccountTurns {
    waiting: Mutex<HashMap<Account, Arc<tokio::sync::Mutex<()>>>>,
}

impl AccountTurns {
    /// Waits for the account's turn, which lasts until the guard is dropped.
    pub(crate) async fn take(&self, install_id: &str, server: &str) -> OwnedMutexGuard<()> {
        let turn = {
            let mut waiting = self.waiting.lock();
            // A turn nobody holds or waits for is only here.
            waiting.retain(|_, turn| Arc::strong_count(turn) > 1);
            let account = (install_id.to_string(), server.to_string());
            waiting.entry(account).or_default().clone()
        };
        turn.lock_owned().await
    }
}
