//! The in-page agent's stand-in for kernel/updates: it has no updater, because the web deploy
//! that serves the page is what updates it (docs/IN-PAGE-AGENT.md).

use crate::kernel::CitadelWorkspaceService;
use citadel_sdk::prelude::Ratchet;

/// Pends for the life of the service, as the native `run` does when no updater is configured.
pub(crate) async fn run<T, R: Ratchet>(_this: CitadelWorkspaceService<T, R>) {
    std::future::pending().await
}
