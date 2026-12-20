//! A running agent whose accounts another one may have run meanwhile: at its start, and while it
//! takes their records or gives its own away. An account's ILM reads what it goes on from once,
//! as it starts, and from then on writes it back whole, so it must not run while its store is
//! replaced, nor once it was copied for another agent to go on from.

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::logging::error;
use citadel_sdk::prelude::Ratchet;

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Before any account signs in.
    pub(crate) async fn was_away(&self) {
        let now = crate::kernel::resume::wall_clock_ms();
        let told = match self.handover_side() {
            Ok(side) => match side.was_away(now).await {
                Ok(()) => side.restarted(now).await,
                away => away,
            },
            Err(refusal) => Err(refusal),
        };
        if let Err((_, why)) = told {
            error!(target: "citadel", "[HANDOVER] the accounts could not be told that another agent may have run them: {why}");
        }
    }
}
