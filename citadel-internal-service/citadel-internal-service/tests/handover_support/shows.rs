//! A page's own requests, and how it shows an agent the accounts its browser has a copy of.

use super::following::Browser;
use citadel_internal_service::kernel::handover::Standby;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    AccountProof, AccountProofAnswer, AccountProofStep, InternalServiceRequest,
    InternalServiceResponse,
};
use std::collections::BTreeSet;
use std::error::Error;
use uuid::Uuid;

pub async fn asks(
    page: &mut Window,
    request: InternalServiceRequest,
) -> Result<InternalServiceResponse, Box<dyn Error>> {
    let id = *request.request_id().ok_or("a request with no id")?;
    page.send(request).await?;
    page.next_of(id).await
}

fn proof(step: AccountProofStep) -> InternalServiceRequest {
    InternalServiceRequest::AccountProof {
        request_id: Uuid::new_v4(),
        step,
    }
}

fn answered(response: InternalServiceResponse) -> Result<AccountProofAnswer, Box<dyn Error>> {
    match response {
        InternalServiceResponse::AccountProof(AccountProof { answer, .. }) => Ok(answer),
        other => Err(format!("not a proof's answer: {other:?}").into()),
    }
}

/// As the page does before it gives or asks for records on a new connection (account-proof.ts).
pub async fn shows(page: &mut Window, browser: &Browser) -> Result<BTreeSet<u64>, Box<dyn Error>> {
    shows_from(page, &browser.standby).await
}

pub async fn shows_from(
    page: &mut Window,
    standby: &Standby,
) -> Result<BTreeSet<u64>, Box<dyn Error>> {
    let asked = answered(asks(page, proof(AccountProofStep::Ask)).await?)?;
    let AccountProofAnswer::Challenge(challenge) = asked else {
        return Err(format!("no number: {asked:?}").into());
    };
    let sign = proof(AccountProofStep::Sign(challenge));
    let signed = standby.answer(sign).await.ok_or("no signature")?;
    let AccountProofAnswer::Signed(signatures) = answered(signed)? else {
        return Err("the browser's agent did not sign".into());
    };
    let shown = answered(asks(page, proof(AccountProofStep::Show(signatures))).await?)?;
    match shown {
        AccountProofAnswer::Proved { cids } => Ok(cids.into_iter().collect()),
        other => Err(format!("not proved: {other:?}").into()),
    }
}
