//! `MachineStats` over a real connection: a page is told about the computer, signed in or not, and
//! a caller with no `Origin` is told only that it may not ask.

use crate::handover::{reached, Done};
use crate::supervised::spawn_agent_for;
use crate::support::{expect, temp_store};
use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::{BindableInterface, PageTcp};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MachineStatsResponse,
};
use std::error::Error;
use uuid::Uuid;

async fn asks<I: BindableInterface>() -> Result<Result<MachineStatsResponse, String>, Box<dyn Error>>
{
    let (agent, _node) = spawn_agent_for::<I>(&temp_store(), Some(AGENT_SUPERVISOR)).await?;
    let mut caller = reached(agent).await?;
    let request_id = Uuid::new_v4();
    common::send(
        &mut caller.0,
        InternalServiceRequest::MachineStats { request_id },
    )
    .await?;
    expect(&mut caller.1, |r| match r {
        InternalServiceResponse::MachineStatsResponse(told) => Some(Ok(told)),
        InternalServiceResponse::MachineStatsFailure(refused) => Some(Err(refused.message)),
        _ => None,
    })
    .await
}

#[tokio::test(flavor = "multi_thread")]
async fn a_page_with_no_account_is_told_and_a_program_that_is_not_a_page_is_refused() -> Done {
    common::setup_log();
    let told = asks::<PageTcp<true>>().await??;
    let machine = told
        .machine
        .expect("the installed agent reads its computer");
    assert!(machine.cores > 0 && machine.memory_total_bytes > 0);
    assert_eq!(told.cid, 0);

    let refused = asks::<TcpIOInterface>().await?;
    assert_eq!(
        refused.unwrap_err(),
        "Only a Citadel page may ask about this computer"
    );
    Ok(())
}
