//! `RemoveLocalAccount` deletes a signed-out account from this agent's store, and refuses one
//! that is signed in here. The page's "Remove" sends it after asking the server (Deregister),
//! whatever the server said; until it existed nothing could delete a signed-out account's files.

use crate::support;

use citadel_internal_service_connector::connector::WrappedSink;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use std::error::Error;
use support::{account, expect, open, register, spawn_agent, spawn_server, temp_store, username};
use uuid::Uuid;

/// The agent's answer: Ok on success, Err with its message on refusal.
async fn remove_local(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut support::Stream,
    cid: u64,
) -> Result<Result<(), String>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    common::send(
        sink,
        InternalServiceRequest::RemoveLocalAccount { request_id, cid },
    )
    .await?;
    expect(stream, |response| match response {
        InternalServiceResponse::RemoveLocalAccountSuccess(s)
            if s.request_id == Some(request_id) =>
        {
            Some(Ok(()))
        }
        InternalServiceResponse::RemoveLocalAccountFailure(f)
            if f.request_id == Some(request_id) =>
        {
            Some(Err(f.message))
        }
        _ => None,
    })
    .await
}

#[tokio::test]
async fn a_signed_in_account_is_refused_and_a_signed_out_one_is_removed(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = format!("localhost:{}", spawn_server().await?);
    let store = temp_store();
    let (agent, _node) = spawn_agent(&store).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &server, &username()).await??;

    let refused = remove_local(&mut sink, &mut stream, cid).await?;
    assert!(
        refused.is_err(),
        "a signed-in account was removed from under its session"
    );
    assert_eq!(
        account(&mut sink, &mut stream, None).await?.len(),
        1,
        "the refused removal took the account"
    );

    let request_id = Uuid::new_v4();
    common::send(
        &mut sink,
        InternalServiceRequest::Disconnect { request_id, cid },
    )
    .await?;
    expect(&mut stream, |r| {
        matches!(r, InternalServiceResponse::DisconnectNotification(_)).then_some(())
    })
    .await?;

    remove_local(&mut sink, &mut stream, cid)
        .await?
        .map_err(|m| format!("a signed-out account's removal was refused: {m}"))?;
    let left: Vec<u64> = account(&mut sink, &mut stream, None)
        .await?
        .into_iter()
        .map(|(c, _)| c)
        .collect();
    assert!(
        !left.contains(&cid),
        "the removed account is still stored: {left:?}"
    );

    // Nothing left to remove (as after a Deregister, which purges it already): still success.
    remove_local(&mut sink, &mut stream, cid)
        .await?
        .map_err(|m| format!("removing an absent account was refused: {m}"))?;
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
