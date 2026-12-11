//! A running agent whose accounts another one may have run meanwhile: at its start, and while it
//! takes their records or gives its own away. An account's ILM reads what it goes on from once,
//! as it starts, and from then on writes it back whole, so it must not run while its store is
//! replaced, nor once it was copied for another agent to go on from.

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::error;
use citadel_sdk::prelude::Ratchet;
use std::time::Duration;

/// A stopped ILM's loops end at their next turn, 200 ms apart.
const LOOPS_END_WITHIN: Duration = Duration::from_millis(500);

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Before any account signs in.
    pub(crate) async fn was_away(&self) {
        let now = crate::kernel::resume::wall_clock_ms();
        let told = match self.handover_side() {
            Ok(side) => side.was_away(now).await,
            Err(refusal) => Err(refusal),
        };
        if let Err((_, why)) = told {
            error!(target: "citadel", "[HANDOVER] the accounts could not be told that another agent may have run them: {why}");
        }
    }

    /// Stops every account's ILM, and returns the accounts for the caller to host again.
    pub(crate) async fn stop_hosting(&self) -> Vec<u64> {
        let hosted = self.ilm_hosts.hosted();
        if hosted.is_empty() {
            return hosted;
        }
        for cid in &hosted {
            self.ilm_hosts.stop(*cid);
        }
        citadel_io::time::sleep(LOOPS_END_WITHIN).await;
        hosted
    }
}
