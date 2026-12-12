//! Deleting an account deletes the files it received. They are stored under the peer that sent
//! them, which another account of this device may know too, so they go by the account's own
//! record of them, and that peer's other files stay.

use crate::an_accepted_chat_file_is_read_into_the_page::{next, send_and_accept, two_peers};
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, KeptFilesAnswer, KeptFilesStep,
};
use std::error::Error;
use uuid::Uuid;

#[tokio::test]
async fn a_deleted_account_takes_the_files_it_received_with_it() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let mut peers = two_peers().await?;
    let (one, two) = peers.split_at_mut(1);
    let (to_a, from_a, cid_a) = &mut one[0];
    let (to_b, from_b, cid_b) = &mut two[0];
    let (cid_a, cid_b) = (*cid_a, *cid_b);
    let mut saved = Vec::new();
    for name in ["photo.png", "photo.png", "notes.txt"] {
        let sent = send_and_accept(
            (to_a, from_a, cid_a),
            (to_b, from_b, cid_b),
            name,
            name.as_bytes(),
        );
        saved.push(sent.await.1);
    }
    let others = saved[0].with_file_name("another account's.png");
    std::fs::write(&others, b"received by another account of this device")?;

    to_b.send(InternalServiceRequest::Deregister {
        request_id: Uuid::new_v4(),
        cid: cid_b,
    })?;
    loop {
        match next(from_b).await {
            InternalServiceResponse::DeregisterSuccess(_) => break,
            InternalServiceResponse::DeregisterFailure(failure) => panic!("{failure:?}"),
            _ => {}
        }
    }
    let left: Vec<_> = saved.iter().filter(|path| path.exists()).collect();
    assert!(left.is_empty(), "still on disk: {left:?}");
    assert!(others.exists(), "another account's file went too");
    Ok(())
}

/// Files are taken from an admitted page only; this client's connection names no page.
#[tokio::test]
async fn files_to_keep_are_not_taken_from_a_client_that_is_no_page() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let mut peers = two_peers().await?;
    let (to, from, _) = &mut peers[0];
    to.send(InternalServiceRequest::KeptFiles {
        request_id: Uuid::new_v4(),
        step: KeptFilesStep::List,
    })?;
    loop {
        if let InternalServiceResponse::KeptFiles(kept) = next(from).await {
            let KeptFilesAnswer::Failed(why) = kept.answer else {
                panic!("answered: {:?}", kept.answer);
            };
            assert!(why.contains("only to an admitted browser page"), "{why}");
            return Ok(());
        }
    }
}
