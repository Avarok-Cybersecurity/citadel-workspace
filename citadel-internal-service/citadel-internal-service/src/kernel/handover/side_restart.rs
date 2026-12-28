//! The installed agent's start, as one side of a handover (`HandoverSide::restarted`).

use super::side::HandoverSide;
use super::{lease, Refusal};
use citadel_internal_service_types::LeaseHolder;

impl HandoverSide {
    /// The installed agent starts holding the lease, as far as it knows. What it changed before is
    /// stamped under the generation it changed it under; it goes on under a new one, so a browser
    /// that took the accounts while it was away (on a view of the lease the failed mirrors left
    /// weeks behind) does not outrank what it writes now. Records it does not change keep their
    /// stamps, so what that browser really did to them is still taken.
    pub(crate) async fn restarted(&self, now_ms: u64) -> Result<(), Refusal> {
        let mut manifest = self.manifest().await?;
        let held = manifest.lease.filter(|held| held.holder == self.me);
        let Some(held) = held.filter(|_| self.me == LeaseHolder::InstalledAgent) else {
            return Ok(());
        };
        self.note_own_changes(&mut manifest, &self.stored().await?);
        manifest.lease = Some(lease::restarted(held, self.me, now_ms));
        self.save(&manifest).await
    }
}

#[cfg(test)]
#[path = "restart_timeline_tests.rs"]
mod restart_timeline_tests;
