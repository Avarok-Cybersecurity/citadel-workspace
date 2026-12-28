//! The three handover requests, answered over one agent's side: the running kernel's
//! (requests/handover.rs) and the in-page agent's standby (standby.rs) give the same answers.

use super::reach::Reach;
use super::side::HandoverSide;
use super::take_rules::Refused;
use super::Refusal;
use crate::kernel::requests::local_db::saved_accounts;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecordsExported, AccountRecordsImported, HandoverFailure,
    InternalServiceRequest, InternalServiceResponse, WriterLeaseState,
};
use citadel_sdk::logging::error;
use uuid::Uuid;

/// `None` for a request that is not a handover one.
pub(crate) async fn respond(
    side: Result<HandoverSide, Refusal>,
    request: InternalServiceRequest,
    now_ms: u64,
    reach: &Reach,
) -> Option<InternalServiceResponse> {
    let (request_id, step) = match &request {
        InternalServiceRequest::ExportAccountRecords { request_id, .. } => (*request_id, "export"),
        InternalServiceRequest::ImportAccountRecords { request_id, .. } => (*request_id, "import"),
        InternalServiceRequest::GetWriterLease { request_id } => (*request_id, "lease"),
        _ => return None,
    };
    Some(
        answer(side, request, now_ms, reach)
            .await
            .unwrap_or_else(|refused| failure(request_id, step, refused)),
    )
}

async fn answer(
    side: Result<HandoverSide, Refusal>,
    request: InternalServiceRequest,
    now_ms: u64,
    reach: &Reach,
) -> Result<InternalServiceResponse, Refused> {
    let side = side?;
    Ok(match request {
        InternalServiceRequest::ExportAccountRecords {
            request_id,
            renew_lease_for_ms,
            with_page_values,
            with_file_keys,
            only_kept_sessions,
        } => {
            let given = match only_kept_sessions {
                true => side.give_kept_sessions(now_ms, reach).await?,
                false => side.give(renew_lease_for_ms, now_ms, reach).await?,
            };
            let mut records = given.records;
            // An asker from before them would refuse the whole set over a kind it cannot read.
            records.records.retain(|record| match record.key {
                AccountRecordKey::PageValues => with_page_values,
                AccountRecordKey::FileKeys => with_file_keys,
                _ => true,
            });
            for record in &mut records.records {
                let page_values = record.key == AccountRecordKey::PageValues;
                let kept = record.bytes.as_deref().filter(|_| page_values);
                if let Some(kept) = kept.and_then(saved_accounts::in_page_values) {
                    record.bytes = Some(kept);
                }
            }
            InternalServiceResponse::AccountRecordsExported(Box::new(AccountRecordsExported {
                cid: 0,
                records,
                request_id: Some(request_id),
                left_out: Some(given.left_out),
                not_proved: Some(given.not_proved),
            }))
        }
        InternalServiceRequest::ImportAccountRecords {
            request_id,
            records,
            lease,
        } => {
            let taken = side.take_in(records, lease, now_ms, reach).await?;
            InternalServiceResponse::AccountRecordsImported(AccountRecordsImported {
                cid: 0,
                lease: taken.lease,
                written: taken.written,
                request_id: Some(request_id),
                holds: Some(taken.holds),
                kept_own: Some(taken.kept_own),
                unsent_apart: None,
            })
        }
        InternalServiceRequest::GetWriterLease { request_id } => {
            InternalServiceResponse::WriterLeaseState(WriterLeaseState {
                cid: 0,
                lease: side.lease().await?,
                request_id: Some(request_id),
            })
        }
        _ => {
            return Err((
                citadel_internal_service_types::HandoverRefusal::Store,
                "not a handover request".to_string(),
            )
                .into())
        }
    })
}

/// The refusal as the page is answered, and said in the log first: at error, under a target the
/// shipped filter keeps. It used to be returned only, so an agent whose every mirror was refused
/// logged nothing, and a log without a refusal proved nothing (2026-12-20).
pub(crate) fn failure(request_id: Uuid, step: &str, refused: Refused) -> InternalServiceResponse {
    let (reason, message) = refused.refusal;
    error!(target: "citadel", "[HANDOVER] {step} refused ({reason:?}): {message}");
    InternalServiceResponse::HandoverFailure(HandoverFailure {
        cid: 0,
        reason,
        message,
        request_id: Some(request_id),
        detail: refused.detail,
    })
}
