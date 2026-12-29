//! The unattended account signed in again after the agent gave its session up: for as long as its
//! server cannot be reached, with a delay that grows to a cap, and never past a real refusal.

use citadel_internal_service_types::{InternalServiceResponse, ServerReconnectFailed};
use std::convert::Infallible;
use std::future::Future;
use std::time::Duration;

use crate::kernel::reconnect::policy::SERVER_RECONNECT;

/// Why the account's run halted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Halt {
    /// The agent gave up reconnecting the session it ran on.
    GivenUp(String),
    /// It did not get as far as running: the server was not reached, or went away again.
    NotNow(String),
    /// Asking again would be answered the same way, or someone signed the account out.
    Final(String),
}

impl From<String> for Halt {
    fn from(why: String) -> Self {
        Self::NotNow(why)
    }
}

/// Runs the account, again each time the agent gave its session up, and returns why it stopped.
/// `run` is told whether it is a run after one; `lost` is told why each such wait began.
/// A first run that does not get as far as running is not repeated.
pub(super) async fn keep_running<F, L>(
    mut run: impl FnMut(bool) -> F,
    lost: impl Fn(String, Duration) -> L,
) -> String
where
    F: Future<Output = Result<Infallible, Halt>>,
    L: Future<Output = ()>,
{
    let mut failed: Option<u32> = None;
    loop {
        let Err(halt) = run(failed.is_some()).await;
        let (why, attempt) = match (halt, failed) {
            (Halt::Final(why), _) | (Halt::NotNow(why), None) => return why,
            (Halt::NotNow(why), Some(attempt)) => (why, attempt.saturating_add(1)),
            (Halt::GivenUp(why), _) => (why, 0),
        };
        failed = Some(attempt);
        let delay = SERVER_RECONNECT.delay_before(attempt);
        lost(why, delay).await;
        tokio::time::sleep(delay).await;
    }
}

/// How `note` ends session `me`, if it does.
pub(super) fn ends(note: &InternalServiceResponse, me: u64) -> Option<Halt> {
    match note {
        InternalServiceResponse::ServerReconnectFailed(ServerReconnectFailed {
            cid,
            reason,
            ..
        }) if *cid == me => Some(Halt::GivenUp(format!("the session was given up: {reason}"))),
        InternalServiceResponse::DisconnectNotification(gone)
            if gone.cid == me && gone.peer_cid.is_none() =>
        {
            Some(Halt::Final("the account was signed out".into()))
        }
        _ => None,
    }
}

#[cfg(test)]
#[path = "again_tests.rs"]
mod tests;
