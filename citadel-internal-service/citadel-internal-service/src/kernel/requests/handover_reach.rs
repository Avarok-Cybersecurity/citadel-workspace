//! The accounts a page's hand-over request reaches (kernel/handover/reach.rs).

use crate::kernel::handover::Reach;
use crate::kernel::requests::signed_in::giver;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::LeaseHolder;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub(super) fn reach<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    connection: Uuid,
) -> Reach {
    if giver(this) == LeaseHolder::InPageAgent {
        return Reach::Every;
    }
    let cids = this
        .account_proofs
        .accounts(connection)
        .into_iter()
        .collect();
    match this.connection_owner_checked {
        true => Reach::Shown(cids),
        false => Reach::ShownByAnyone {
            cids,
            opened_the_identity: this.account_proofs.opened_the_identity(connection),
        },
    }
}
