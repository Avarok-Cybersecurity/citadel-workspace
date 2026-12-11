//! The agent answers which file transfers it holds for a session.
//!
//! A page keeps a record of each transfer it shows, and the agent keeps the
//! transfer. After a reload, or an agent restart, the page used to reattach by
//! the request id it kept and wait for ticks; a restarted agent sends none, so
//! the bubble said "transferring…" for good. Now the page asks. This drives a
//! real transfer between two agents and asks at each stage: an unanswered offer
//! is held, a finished stream is reported with how it ended, and a session the
//! agent does not hold is a failure rather than an empty answer.

use citadel_internal_service_test_common as common;

use citadel_internal_service_types::{
    FileSource, FileTransferRequestNotification, FileTransferTickNotification,
    FinishedFileTransfer, HeldFileTransfersSuccess, InternalServiceRequest,
    InternalServiceResponse,
};
use citadel_sdk::prelude::*;
use common::{get_free_port, register_and_connect_to_server_then_peers};
use std::error::Error;
use std::net::SocketAddr;
use std::path::PathBuf;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

const TEST_FILE: &str = "../resources/test.txt";

type Answer = Result<HeldFileTransfersSuccess, String>;

/// Asks, and returns the answer to THIS request, skipping anything else.
async fn ask(
    to: &UnboundedSender<InternalServiceRequest>,
    from: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
) -> Answer {
    let request_id = Uuid::new_v4();
    to.send(InternalServiceRequest::HeldFileTransfers { request_id, cid })
        .expect("send");
    loop {
        match from.recv().await.expect("agent stream ended") {
            InternalServiceResponse::HeldFileTransfersSuccess(held)
                if held.request_id == Some(request_id) =>
            {
                return Ok(held)
            }
            InternalServiceResponse::HeldFileTransfersFailure(failure)
                if failure.request_id == Some(request_id) =>
            {
                return Err(failure.message)
            }
            _ => continue,
        }
    }
}

async fn until_terminal(from: &mut UnboundedReceiver<InternalServiceResponse>) {
    loop {
        if let InternalServiceResponse::FileTransferTickNotification(
            FileTransferTickNotification { status, .. },
        ) = from.recv().await.expect("agent stream ended")
        {
            if matches!(
                status,
                ObjectTransferStatus::TransferComplete | ObjectTransferStatus::ReceptionComplete
            ) {
                return;
            }
        }
    }
}

#[tokio::test]
async fn an_offer_and_its_finished_streams_are_reported_and_an_unknown_session_fails(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let addrs: Vec<SocketAddr> = (0..2)
        .map(|_| format!("127.0.0.1:{}", get_free_port()).parse().unwrap())
        .collect();
    let mut peers =
        register_and_connect_to_server_then_peers::<StackedRatchet>(addrs, None, None).await?;
    let (one, two) = peers.split_at_mut(1);
    let (to_a, from_a, cid_a) = &mut one[0];
    let (to_b, from_b, cid_b) = &mut two[0];

    let held = ask(to_b, from_b, *cid_b).await?;
    assert!(held.moving.is_empty() && held.finished.is_empty() && held.offers.is_empty());

    let send_id = Uuid::new_v4();
    to_a.send(InternalServiceRequest::SendFile {
        request_id: send_id,
        source: FileSource::Path(PathBuf::from(TEST_FILE)),
        cid: *cid_a,
        transfer_type: TransferType::FileTransfer,
        peer_cid: Some(*cid_b),
        chunk_size: None,
    })?;
    let metadata = loop {
        if let InternalServiceResponse::FileTransferRequestNotification(
            FileTransferRequestNotification { metadata, .. },
        ) = from_b.recv().await.unwrap()
        {
            break metadata;
        }
    };
    let offered = ask(to_b, from_b, *cid_b).await?;
    assert_eq!(
        offered.offers.iter().map(|o| o.0).collect::<Vec<_>>(),
        vec![metadata.object_id.0],
        "the unanswered offer is not reported held"
    );

    let accept_id = Uuid::new_v4();
    to_b.send(InternalServiceRequest::RespondFileTransfer {
        cid: *cid_b,
        peer_cid: *cid_a,
        object_id: metadata.object_id as _,
        accept: true,
        download_location: None,
        request_id: accept_id,
    })?;
    until_terminal(from_b).await;
    until_terminal(from_a).await;

    let received = ask(to_b, from_b, *cid_b).await?;
    assert!(
        received.offers.is_empty(),
        "an answered offer is still reported waiting"
    );
    assert!(
        received.moving.is_empty(),
        "a finished reception is still reported moving"
    );
    assert_eq!(
        received.finished,
        vec![FinishedFileTransfer {
            request_id: accept_id,
            complete: true
        }]
    );
    let sent = ask(to_a, from_a, *cid_a).await?;
    assert_eq!(
        sent.finished,
        vec![FinishedFileTransfer {
            request_id: send_id,
            complete: true
        }]
    );

    let unknown = ask(to_a, from_a, cid_a.wrapping_add(7_000_000)).await;
    assert!(
        unknown.is_err(),
        "a session the agent does not hold answered: {unknown:?}"
    );
    Ok(())
}
