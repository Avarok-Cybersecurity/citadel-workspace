//! A LocalDB that is a plain map: the shape of the agent's store, no socket.

use super::*;
use citadel_internal_service_types::{
    LocalDBDeleteKVSuccess, LocalDBGetAllKVSuccess, LocalDBGetKVFailure, LocalDBGetKVSuccess,
    LocalDBSetKVSuccess,
};
use parking_lot::Mutex as SyncMutex;
use std::collections::HashMap;

/// A row reported set aside: (account, queue, peer).
pub(crate) type SetAside = (u64, QueueKind, Option<u64>);

/// A LocalDB as a map from the full key to its value.
#[derive(Clone, Default)]
pub(crate) struct MapChannel {
    pub(crate) store: Arc<SyncMutex<HashMap<String, Vec<u8>>>>,
    /// Every key written or deleted, in order: what pins the commit order.
    pub(crate) log: Arc<SyncMutex<Vec<String>>>,
    /// Every row reported set aside: (account, queue, peer).
    pub(crate) set_aside: Arc<SyncMutex<Vec<SetAside>>>,
}

impl MapChannel {
    fn answer(&self, request: InternalServiceRequest) -> InternalServiceResponse {
        match request {
            InternalServiceRequest::LocalDBGetKV {
                request_id,
                cid,
                peer_cid,
                key,
            } => match self.store.lock().get(&key).cloned() {
                Some(value) => InternalServiceResponse::LocalDBGetKVSuccess(LocalDBGetKVSuccess {
                    cid,
                    peer_cid,
                    key,
                    value,
                    request_id: Some(request_id),
                }),
                None => InternalServiceResponse::LocalDBGetKVFailure(LocalDBGetKVFailure {
                    cid,
                    peer_cid,
                    message: KEY_NOT_FOUND.to_string(),
                    request_id: Some(request_id),
                }),
            },
            InternalServiceRequest::LocalDBSetKV {
                request_id,
                cid,
                peer_cid,
                key,
                value,
            } => {
                self.log.lock().push(format!("set {key}"));
                self.store.lock().insert(key.clone(), value);
                InternalServiceResponse::LocalDBSetKVSuccess(LocalDBSetKVSuccess {
                    cid,
                    peer_cid,
                    key,
                    request_id: Some(request_id),
                })
            }
            InternalServiceRequest::LocalDBDeleteKV {
                request_id,
                cid,
                peer_cid,
                key,
            } => {
                self.log.lock().push(format!("delete {key}"));
                self.store.lock().remove(&key);
                InternalServiceResponse::LocalDBDeleteKVSuccess(LocalDBDeleteKVSuccess {
                    cid,
                    peer_cid,
                    key,
                    request_id: Some(request_id),
                })
            }
            InternalServiceRequest::LocalDBGetAllKV {
                request_id,
                cid,
                peer_cid,
            } => InternalServiceResponse::LocalDBGetAllKVSuccess(LocalDBGetAllKVSuccess {
                cid,
                peer_cid,
                map: self.store.lock().clone(),
                request_id: Some(request_id),
            }),
            InternalServiceRequest::Batched {
                request_id,
                commands,
            } => InternalServiceResponse::BatchedResponse(BatchedResponseData {
                cid: 0,
                request_id: Some(request_id),
                results: commands.into_iter().map(|c| self.answer(c)).collect(),
            }),
            other => panic!("the backend sent a request it should not: {other:?}"),
        }
    }
}

#[async_trait]
impl BackendChannel for MapChannel {
    async fn request(
        &self,
        request: InternalServiceRequest,
        _request_id: Uuid,
    ) -> Result<InternalServiceResponse, BackendError<WrappedMessage>> {
        Ok(self.answer(request))
    }

    fn set_aside(&self, cid: u64, queue: QueueKind, peer_cid: Option<u64>) {
        self.set_aside.lock().push((cid, queue, peer_cid));
    }
}
