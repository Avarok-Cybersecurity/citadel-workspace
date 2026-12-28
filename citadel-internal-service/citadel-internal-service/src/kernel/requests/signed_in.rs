//! Whether a request comes from someone who signed in here (kernel/account_proof): asked where an
//! answer hands out, or vouches for, something no copy of the account holds.

use crate::kernel::account_proof::ledger::Level;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::LeaseHolder;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// Which agent this is.
#[cfg(feature = "test-seams")]
pub(super) fn giver<T, R: Ratchet>(this: &CitadelWorkspaceService<T, R>) -> LeaseHolder {
    this.seams.giver()
}

#[cfg(not(feature = "test-seams"))]
pub(super) fn giver<T, R: Ratchet>(_this: &CitadelWorkspaceService<T, R>) -> LeaseHolder {
    crate::kernel::handover::THIS_AGENT
}

/// The page's own agent has no client but the page, which holds everything the agent does.
pub(super) fn signed_in_here<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
    cid: u64,
) -> bool {
    match giver(this) {
        LeaseHolder::InPageAgent => true,
        LeaseHolder::InstalledAgent => this.account_proofs.may(connection, cid, Level::SignedIn),
    }
}
