//! Tells every window attached to the account.

use crate::kernel::supervisor::ports::Reporter;
use crate::kernel::supervisor::types::SupervisorEvent;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::prelude::Ratchet;

pub(super) struct WindowReporter<T, R: Ratchet> {
    pub this: CitadelWorkspaceService<T, R>,
    pub cid: u64,
}

impl<T: IOInterface + Sync, R: Ratchet> Reporter for WindowReporter<T, R> {
    fn report(&self, event: SupervisorEvent) {
        crate::kernel::membership::tell_windows(
            &self.this,
            self.cid,
            InternalServiceResponse::SupervisorNotification(event.wire(self.cid)),
        );
    }
}
