//! Whether the protocol is healing a session's link to its server (`NodeResult::LinkHeal`).
//!
//! Kept apart from `LinkState` on purpose. That one tracks the AGENT's own reconnect, and
//! `on_unrequested_drop` reads `Reconnecting` there as "a reconnect is already running": marked
//! during a heal, the drop a failed heal reports would start no reconnect, and the session would
//! never come back. A heal is the protocol's; the agent only needs to know the link is down
//! meanwhile, so a window's proof is answered "reconnecting" at once instead of being sent to a
//! server nobody can reach and waiting out its answer.

use citadel_sdk::prelude::HealStep;
use std::sync::Arc;
use tokio::sync::watch;

#[cfg(test)]
#[path = "heal_tests.rs"]
mod tests;

/// One per session. Clones share it, so a proof awaiting the server sees a heal begin.
#[derive(Clone)]
pub(crate) struct Heal(Arc<watch::Sender<bool>>);

impl Default for Heal {
    fn default() -> Self {
        Self(Arc::new(watch::channel(false).0))
    }
}

impl Heal {
    /// Takes in one step of the protocol's heal; a step newer than this agent changes nothing.
    pub(crate) fn step(&self, step: &HealStep) {
        if let Some(on) = healing_after(step) {
            self.0.send_replace(on);
        }
    }

    /// A new link was installed (reconnect/link.rs): whatever healed or failed before, it is up.
    pub(crate) fn installed(&self) {
        self.0.send_replace(false);
    }

    pub(crate) fn is_on(&self) -> bool {
        *self.0.borrow()
    }

    /// What `work` gives, unless a heal begins first: then `None`, at once. For a question to the
    /// server, which nobody will answer once the link is down.
    pub(crate) async fn unless_begun<T>(
        &self,
        work: impl std::future::Future<Output = T>,
    ) -> Option<T> {
        tokio::select! {
            biased;
            done = work => Some(done),
            () = self.begun() => None,
        }
    }

    /// Resolves once a heal begins or ends.
    #[cfg(feature = "vpn")]
    pub(crate) fn changes(&self) -> futures::future::BoxFuture<'static, ()> {
        let mut seen = self.0.subscribe();
        Box::pin(async move {
            let _gone = seen.changed().await;
        })
    }

    /// Resolves once a heal is under way: at once if one already is.
    pub(crate) async fn begun(&self) {
        let mut seen = self.0.subscribe();
        // The sender lives as long as `self`, so the wait ends only when a heal begins.
        let _ = seen.wait_for(|on| *on).await;
    }
}

/// Whether the link is being healed after `step`. Every end of a heal clears it: a reattach is
/// up, and a refusal or giving up ends the session, whose drop the agent's reconnect takes over.
fn healing_after(step: &HealStep) -> Option<bool> {
    match step {
        HealStep::Failed { .. } => Some(true),
        HealStep::Reattached | HealStep::Refused { .. } | HealStep::GaveUp => Some(false),
        _ => None,
    }
}
