//! A sign-out on the installed agent, written down before it is answered. Its sessions are in
//! memory alone, so a restart says of one that is gone only what the manifest does: without this,
//! a page's copy of a session that was ended would sign it in again.

use super::lease::writing_generation;
use super::manifest::Manifest;
use super::side::HandoverSide;
use super::Refusal;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{AccountRecordKey, LeaseHolder};
use citadel_io::time::timeout;
use citadel_sdk::logging::error;
use citadel_sdk::prelude::Ratchet;
use std::time::Duration;

/// A hand-over under way is waited out; one that hangs does not keep anybody signed in.
const BUDGET: Duration = Duration::from_secs(10);

impl Manifest {
    /// The session of `cid` ended here. Where another agent is the writer it ends as it was last
    /// stamped, and what that agent wrote since is newer.
    fn signed_out(&mut self, me: LeaseHolder, cid: u64) {
        let key = AccountRecordKey::KeptSession { cid };
        if writing_generation(self.lease, me).is_some() {
            return self.ended(me, &[key]);
        }
        let last = self.stamps().get(&key).map(|stamp| stamp.generation);
        if let Some(generation) = last {
            self.written(key, generation, None);
        }
    }
}

impl HandoverSide {
    /// Those of `cids` with no session here ended just now. One that signed in again meanwhile, in
    /// this window or another, goes on.
    pub(super) async fn stamp_sign_out(&self, cids: &[u64]) -> Result<(), Refusal> {
        let mut manifest = self.manifest().await?;
        let live = |cid| self.ports.iter().any(|port| port.signed_in().contains(cid));
        for cid in cids.iter().filter(|cid| !live(cid)) {
            manifest.signed_out(self.me, *cid);
        }
        self.save(&manifest).await
    }
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Called once the sessions are off the map and before the sign-out is answered. An error is
    /// for the person: they are signed out, and may not stay so.
    pub(crate) async fn save_sign_out(&self, cids: &[u64]) -> Result<(), String> {
        // A shelf has only what is still signed in (kernel/kept_sessions).
        if self.kept_sessions.is_some() || cids.is_empty() {
            return Ok(());
        }
        let saved = timeout(BUDGET, async {
            let _turn = self.manifest_turn.lock().await;
            self.handover_side()?.stamp_sign_out(cids).await
        });
        let why = match saved.await {
            Ok(Ok(())) => return Ok(()),
            Ok(Err((_, why))) => why,
            Err(_elapsed) => format!("no turn within {BUDGET:?}"),
        };
        error!(target: "citadel", "[HANDOVER] the sign-out of {cids:?} is not written down: {why}");
        Err(format!(
            "Signed out, but this device could not write that down, so a restart of the agent may sign in again: {why}"
        ))
    }
}

#[cfg(test)]
#[path = "sign_out_tests.rs"]
mod tests;
