//! The fake agent's answers to its ILM's store requests: one map per account.

use super::FakeAgent;
use citadel_internal_service_types::{
    BatchedResponseData, InternalServiceRequest, InternalServiceResponse, LocalDBDeleteKVSuccess,
    LocalDBGetAllKVSuccess, LocalDBGetKVFailure, LocalDBGetKVSuccess, LocalDBSetKVSuccess,
    KEY_NOT_FOUND,
};

impl FakeAgent {
    pub(super) fn answer(&self, request: InternalServiceRequest) -> InternalServiceResponse {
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
                self.writes.lock().push(key.clone());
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
            other => panic!("the ILM made a request the agent does not answer for it: {other:?}"),
        }
    }
}
