//! The handover requests (kernel/handover, docs/AGENT-HANDOVER.md), answered only to a page:
//! on the installed agent, a connection whose handshake carried an Origin the agent's
//! `OriginPolicy` admitted; on the in-page agent, its own page, the only client it has. A native
//! client has no browser store to hand over to, and is refused.

use crate::kernel::handover::respond;
use crate::kernel::kept_files;
#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::kept_files::accounts::Accounts;
#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::kept_files::Keep;
use crate::kernel::kept_messages;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
#[cfg(not(target_arch = "wasm32"))]
use citadel_internal_service_types::KeptMessagesTaken;
use citadel_internal_service_types::{
    HandoverRefusal, InternalServiceRequest, InternalServiceResponse, KeptFilesAnswer,
    KeptFilesStep, KeptMessagesAnswer, KeptMessagesStep,
};
use citadel_sdk::prelude::Ratchet;
#[cfg(not(target_arch = "wasm32"))]
use std::sync::Arc;
use uuid::Uuid;

const FOR_PAGES: &str = "account records are handed only to an admitted browser page";

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let from_a_page = cfg!(target_arch = "wasm32") || this.control_origins.origin(&uuid).is_some();
    if let InternalServiceRequest::KeptFiles { request_id, step } = request {
        let done = match from_a_page {
            true => take(this, step).await,
            false => Err(FOR_PAGES.to_string()),
        };
        let response = InternalServiceResponse::KeptFiles(kept_files::answer(request_id, done));
        return Some(HandledRequestResult { response, uuid });
    }
    if let InternalServiceRequest::KeptMessages { request_id, step } = request {
        let done = match from_a_page {
            true => gather(this, step).await,
            false => Err(FOR_PAGES.to_string()),
        };
        let response =
            InternalServiceResponse::KeptMessages(kept_messages::answer(request_id, done));
        return Some(HandledRequestResult { response, uuid });
    }
    let side = if from_a_page {
        this.handover_side()
    } else {
        Err((HandoverRefusal::NotAPage, FOR_PAGES.to_string()))
    };
    // Records that are lent (a mirror) come with a lease to renew; these are the other agent's
    // from here on.
    let gives = matches!(
        request,
        InternalServiceRequest::ExportAccountRecords {
            renew_lease_for_ms: None,
            ..
        }
    );
    let takes = matches!(request, InternalServiceRequest::ImportAccountRecords { .. });
    let still = match from_a_page && (gives || takes) {
        true => Some(this.ilm_hosts.stand_still().await),
        false => None,
    };
    let side = match &still {
        Some(still) if !still.ended => Err((
            HandoverRefusal::Store,
            "a conversation is still being written down".to_string(),
        )),
        _ => side,
    };
    let response = respond(side, request, crate::kernel::resume::wall_clock_ms()).await;
    // A message taken in after the records were read would be acknowledged, and be in none.
    let given = matches!(
        response,
        Some(InternalServiceResponse::AccountRecordsExported(_))
    );
    let hosted = still.map(|still| still.accounts).unwrap_or_default();
    if !given {
        for cid in hosted {
            this.host_ilm_for(cid).await;
        }
    }
    let response = response?;
    Some(HandledRequestResult { response, uuid })
}

/// A running agent takes files and gives none: what it holds, a page reads by its own requests.
#[cfg(not(target_arch = "wasm32"))]
async fn take<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    step: KeptFilesStep,
) -> Result<KeptFilesAnswer, String> {
    let KeptFilesStep::Take {
        file,
        offset,
        data,
        sha256,
    } = step
    else {
        return Err("a running agent gives no files".into());
    };
    let manager = this.remote().account_manager();
    let store = manager.get_backend_type().file_store();
    let keep = Keep {
        accounts: Arc::new(manager.get_persistence_handler().clone()),
        files: this.files()?,
        store: store.ok_or("this agent keeps no files")?,
    };
    let taken = keep.take(&this.taking, file, offset, &data, sha256.as_deref());
    taken.await.map(KeptFilesAnswer::Taken)
}

#[cfg(target_arch = "wasm32")]
async fn take<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _step: KeptFilesStep,
) -> Result<KeptFilesAnswer, String> {
    Err("files are moved to the installed agent, not to this one".into())
}

/// It takes conversations too, and gives none: its own a page reads by its own requests.
#[cfg(not(target_arch = "wasm32"))]
async fn gather<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    step: KeptMessagesStep,
) -> Result<KeptMessagesAnswer, String> {
    let KeptMessagesStep::Take {
        conversation,
        from,
        records,
        sha256,
    } = step
    else {
        return Err("a running agent gives no conversations".into());
    };
    let accounts = this.remote().account_manager().get_persistence_handler();
    if !accounts.own().await?.contains(&conversation.cid) {
        return Ok(KeptMessagesAnswer::Taken(KeptMessagesTaken::Unknown));
    }
    let (slot, engine) = (&this.gathering, &this.conversations);
    let taken = kept_messages::take::take(slot, engine, this, conversation, from, records, sha256);
    taken.await.map(KeptMessagesAnswer::Taken)
}

#[cfg(target_arch = "wasm32")]
async fn gather<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _step: KeptMessagesStep,
) -> Result<KeptMessagesAnswer, String> {
    Err("conversations are moved to the installed agent, not to this one".into())
}
