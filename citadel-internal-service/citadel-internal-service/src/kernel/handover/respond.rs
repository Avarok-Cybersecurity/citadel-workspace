//! The three handover requests, answered over one agent's side: the running kernel's
//! (requests/handover.rs) and the in-page agent's standby (standby.rs) give the same answers.

use super::side::HandoverSide;
use super::Refusal;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecordsExported, AccountRecordsImported, HandoverFailure,
    InternalServiceRequest, InternalServiceResponse, WriterLeaseState,
};
use uuid::Uuid;

/// `None` for a request that is not a handover one.
pub(crate) async fn respond(
    side: Result<HandoverSide, Refusal>,
    request: InternalServiceRequest,
    now_ms: u64,
) -> Option<InternalServiceResponse> {
    let request_id = match &request {
        InternalServiceRequest::ExportAccountRecords { request_id, .. }
        | InternalServiceRequest::ImportAccountRecords { request_id, .. }
        | InternalServiceRequest::GetWriterLease { request_id } => *request_id,
        _ => return None,
    };
    Some(
        answer(side, request, now_ms)
            .await
            .unwrap_or_else(|refusal| failure(request_id, refusal)),
    )
}

async fn answer(
    side: Result<HandoverSide, Refusal>,
    request: InternalServiceRequest,
    now_ms: u64,
) -> Result<InternalServiceResponse, Refusal> {
    let side = side?;
    Ok(match request {
        InternalServiceRequest::ExportAccountRecords {
            request_id,
            renew_lease_for_ms,
            with_page_values,
        } => {
            let mut records = side.export(renew_lease_for_ms, now_ms).await?;
            // An asker from before them would refuse the whole set over a kind it cannot read.
            records
                .records
                .retain(|record| with_page_values || record.key != AccountRecordKey::PageValues);
            InternalServiceResponse::AccountRecordsExported(Box::new(AccountRecordsExported {
                cid: 0,
                records,
                request_id: Some(request_id),
            }))
        }
        InternalServiceRequest::ImportAccountRecords {
            request_id,
            records,
            lease,
        } => {
            let (lease, written) = side.import(records, lease, now_ms).await?;
            InternalServiceResponse::AccountRecordsImported(AccountRecordsImported {
                cid: 0,
                lease,
                written,
                request_id: Some(request_id),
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
            ))
        }
    })
}

fn failure(request_id: Uuid, (reason, message): Refusal) -> InternalServiceResponse {
    InternalServiceResponse::HandoverFailure(HandoverFailure {
        cid: 0,
        reason,
        message,
        request_id: Some(request_id),
    })
}
