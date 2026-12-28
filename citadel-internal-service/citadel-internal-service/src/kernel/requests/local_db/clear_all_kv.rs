use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, LocalDBClearAllKVFailure,
    LocalDBClearAllKVSuccess,
};
use citadel_sdk::backend_kv_store::BackendHandler;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// Which keys of a bucket a clear may remove, beyond the reserved ones it never does.
pub(crate) type MayClear<'a> = &'a (dyn Fn(&str) -> bool + Sync);

/// Clear the bucket `request` names of every key a window clears that `may_clear` allows.
pub async fn handle<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
    may_clear: MayClear<'_>,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::LocalDBClearAllKV {
        request_id,
        cid,
        peer_cid,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };

    // An unknown CID is a normal client input — the dev backend drops accounts
    // on restart while browsers keep their CIDs — and it used to panic this
    // task, so the request was never answered at all.
    let remote = match super::generate_remote(this.remote(), cid, peer_cid).await {
        Ok(remote) => remote,
        Err(err) => {
            let response =
                InternalServiceResponse::LocalDBClearAllKVFailure(LocalDBClearAllKVFailure {
                    cid,
                    peer_cid,
                    message: err.into_string(),
                    request_id: Some(request_id),
                });
            return Some(HandledRequestResult { response, uuid });
        }
    };
    let response =
        backend_handler_clear_all(&remote, cid, peer_cid, Some(request_id), may_clear).await;

    Some(HandledRequestResult { response, uuid })
}

/// Every key a window may clear, one by one: the apps' records stay (local_db/mod.rs), so
/// this is not `remove_all`. Only a window asks this; the agent never clears a bucket.
async fn clear_for_window<R: Ratchet>(
    remote: &impl BackendHandler<R>,
    may_clear: MayClear<'_>,
) -> Result<(), citadel_sdk::prelude::NetworkError> {
    let stored = remote.get_all().await?;
    for key in super::keys_a_window_clears(&stored) {
        if may_clear(&key) {
            remote.remove(&key).await?;
        }
    }
    Ok(())
}

// backend handler clear all
async fn backend_handler_clear_all<R: Ratchet>(
    remote: &impl BackendHandler<R>,
    cid: u64,
    peer_cid: Option<u64>,
    request_id: Option<Uuid>,
    may_clear: MayClear<'_>,
) -> InternalServiceResponse {
    match clear_for_window(remote, may_clear).await {
        Ok(()) => InternalServiceResponse::LocalDBClearAllKVSuccess(LocalDBClearAllKVSuccess {
            cid,
            peer_cid,
            request_id,
        }),
        Err(err) => InternalServiceResponse::LocalDBClearAllKVFailure(LocalDBClearAllKVFailure {
            cid,
            peer_cid,
            message: err.into_string(),
            request_id,
        }),
    }
}
