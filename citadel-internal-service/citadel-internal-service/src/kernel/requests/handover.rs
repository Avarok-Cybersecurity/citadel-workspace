//! The handover requests (kernel/handover, docs/AGENT-HANDOVER.md), answered only to a page:
//! on the installed agent, a connection whose handshake carried an Origin the agent's
//! `OriginPolicy` admitted; on the in-page agent, its own page, the only client it has. A native
//! client has no browser store to hand over to, and is refused.

use crate::kernel::account_proof::{self, ledger::Earned};
use crate::kernel::handover::{failure, refused_export, respond, with_a_lasting_lease, Reach};
use crate::kernel::kept_files;
#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::kept_files::accounts::Accounts;
#[cfg(not(target_arch = "wasm32"))]
use crate::kernel::kept_files::Keep;
use crate::kernel::kept_messages;
use crate::kernel::requests::handover_listed::{listed, note, Asked};
use crate::kernel::requests::handover_reach::reach;
use crate::kernel::requests::handover_removed;
use crate::kernel::requests::signed_in::giver;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
#[cfg(not(target_arch = "wasm32"))]
use citadel_internal_service_types::KeptMessagesTaken;
use citadel_internal_service_types::{
    AccountProofAnswer, AccountProofStep, AccountRecordKey, HandoverRefusal,
    InternalServiceRequest, InternalServiceResponse, KeptFilesAnswer, KeptFilesStep,
    KeptMessagesAnswer, KeptMessagesStep, LeaseHolder,
};
use citadel_sdk::prelude::Ratchet;
#[cfg(not(target_arch = "wasm32"))]
use std::sync::Arc;
use uuid::Uuid;

pub(super) const FOR_PAGES: &str = "account records are handed only to an admitted browser page";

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
            true => gather(this, uuid, step).await,
            false => Err(FOR_PAGES.to_string()),
        };
        let response =
            InternalServiceResponse::KeptMessages(kept_messages::answer(request_id, done));
        return Some(HandledRequestResult { response, uuid });
    }
    if let InternalServiceRequest::AccountProof { request_id, step } = request {
        let response =
            account_proof::answer(request_id, prove(this, uuid, step, from_a_page).await);
        return Some(HandledRequestResult { response, uuid });
    }
    if let InternalServiceRequest::ListRecordCopies { request_id } = request {
        let response = listed(this, request_id, from_a_page).await;
        return Some(HandledRequestResult { response, uuid });
    }
    let response = answer(this, request, from_a_page, uuid).await?;
    Some(HandledRequestResult { response, uuid })
}

/// A page shows this agent which accounts it has a copy of; the page's own agent signs for it.
async fn prove<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    step: AccountProofStep,
    from_a_page: bool,
) -> Result<AccountProofAnswer, String> {
    let accounts = this.remote().account_manager().get_persistence_handler();
    match giver(this) {
        _ if !from_a_page => Err(FOR_PAGES.to_string()),
        LeaseHolder::InPageAgent => account_proof::signs(accounts, step).await,
        LeaseHolder::InstalledAgent => {
            let now = crate::kernel::resume::wall_clock_ms();
            account_proof::checks(&this.account_proofs, accounts, uuid, step, now).await
        }
    }
}

/// An export, an import or a lease, listed once it is answered (handover_listed.rs).
async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    mut request: InternalServiceRequest,
    from_a_page: bool,
    uuid: Uuid,
) -> Option<InternalServiceResponse> {
    let asked = Asked::of(&request);
    let others = match from_a_page {
        true => handover_removed::before(this, uuid, &mut request, &reach(this, uuid)).await,
        false => Default::default(),
    };
    let reach = reach(this, uuid);
    let showing = this.account_proofs.showing();
    let _begins = match this.begins_from(&request) {
        Ok(begins) => begins,
        Err((id, why)) => return Some(failure(id, "import", (HandoverRefusal::Store, why).into())),
    };
    let mut response = answer_unlisted(this, request, from_a_page, &reach).await?;
    handover_removed::after(this, uuid, &mut response, &others).await;
    // Taken only from someone who has the account (kernel/handover/side_take.rs `shown`).
    if let InternalServiceResponse::AccountRecordsImported(imported) = &response {
        for key in &imported.written {
            if let AccountRecordKey::Account { cid } = key {
                showing.earned(uuid, *cid, Earned::Copy);
            }
        }
    }
    if let Some(asked) = asked {
        note(this, uuid, asked, &response).await;
    }
    Some(response)
}

async fn answer_unlisted<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: InternalServiceRequest,
    from_a_page: bool,
    reach: &Reach,
) -> Option<InternalServiceResponse> {
    let request = match giver(this) {
        LeaseHolder::InstalledAgent => with_a_lasting_lease(request),
        LeaseHolder::InPageAgent => request,
    };
    // Before anything is read, or stopped for it.
    if let InternalServiceRequest::ExportAccountRecords { request_id, .. } = &request {
        let refused = refused_export(giver(this), &request).filter(|_| from_a_page);
        if let Some(refused) = refused {
            return Some(failure(*request_id, "export", refused));
        }
    }
    let side = if from_a_page {
        this.handover_side()
    } else {
        Err((HandoverRefusal::NotAPage, FOR_PAGES.to_string()))
    };
    // From here on the other agent's, unlike a mirror, which comes with a lease to renew.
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
    let turn = this.manifest_turn.lock().await;
    let response = respond(side, request, crate::kernel::resume::wall_clock_ms(), reach).await;
    drop(turn);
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
    response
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
    uuid: Uuid,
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
    if !accounts.own().await?.contains(&conversation.cid)
        || handover_removed::is_of_a_removed_one(this, uuid, conversation.cid).await?
    {
        return Ok(KeptMessagesAnswer::Taken(KeptMessagesTaken::Unknown));
    }
    let (slot, engine) = (&this.gathering, &this.conversations);
    let taken = kept_messages::take::take(slot, engine, this, conversation, from, records, sha256);
    taken.await.map(KeptMessagesAnswer::Taken)
}

#[cfg(target_arch = "wasm32")]
async fn gather<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _uuid: Uuid,
    _step: KeptMessagesStep,
) -> Result<KeptMessagesAnswer, String> {
    Err("conversations are moved to the installed agent, not to this one".into())
}
