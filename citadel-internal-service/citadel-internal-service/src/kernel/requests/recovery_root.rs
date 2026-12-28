//! Whether this agent can make the account a new recovery phrase (kernel/revfs_seed): it needs
//! the account's root, which a browser that was only lent file keys does not have.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::{revfs_seed, CitadelWorkspaceService};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, RecoveryRoot,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::RecoveryRoot { request_id, cid } = request else {
        unreachable!("the dispatcher sends only RecoveryRoot here")
    };
    let asked = revfs_seed::root_state(this.revfs_vault.get(), this.remote(), cid).await;
    let (state, message) = match asked {
        Ok(state) => (Some(state), None),
        Err(why) => (None, Some(why)),
    };
    let response = InternalServiceResponse::RecoveryRoot(RecoveryRoot {
        cid,
        state,
        message,
        request_id: Some(request_id),
    });
    Some(HandledRequestResult { response, uuid })
}
