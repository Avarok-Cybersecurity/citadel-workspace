//! `RemoveLocalAccount`: a signed-out account deleted from this agent's store, and nowhere else.
//!
//! The page's "Remove" asks the server first (`Deregister`, which needs a session), and then, what
//! ever the server said, removes the account here. Deregister's own success already purges the
//! SDK's account file, so this answers success for an account with nothing left to remove.
//! Refused while the account has a session here: that session is Deregistered or Disconnected
//! first, so no live session ever loses its files from under it.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, RemoveLocalAccountFailure,
    RemoveLocalAccountSuccess,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub(crate) const SIGNED_IN: &str =
    "the account is signed in here: sign it out or deregister it first";

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::RemoveLocalAccount { request_id, cid } = request else {
        unreachable!("Should never happen if programmed properly")
    };
    let failure = |message: String| {
        warn!(target: "citadel", "RemoveLocalAccount refused for CID {cid}: {message}");
        InternalServiceResponse::RemoveLocalAccountFailure(RemoveLocalAccountFailure {
            cid,
            message,
            request_id: Some(request_id),
        })
    };
    let response = if this.server_connection_map.read().contains_key(&cid) {
        failure(SIGNED_IN.to_string())
    } else {
        match this.handover_side() {
            Err((_, message)) => failure(message),
            Ok(side) => match side.remove_account(cid).await {
                Err((_, message)) => failure(message),
                Ok(()) => {
                    let _pruned = this.prune_cid_scoped_state(cid, None);
                    #[cfg(feature = "vpn")]
                    crate::kernel::vpn::drive::signed_out(this, cid);
                    info!(target: "citadel", "Removed account {cid} from this agent's store");
                    InternalServiceResponse::RemoveLocalAccountSuccess(RemoveLocalAccountSuccess {
                        cid,
                        request_id: Some(request_id),
                    })
                }
            },
        }
    };
    Some(HandledRequestResult { response, uuid })
}
