//! An object held for a peer, as a page offers one to the installed agent.

use super::shows::asks;
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, KeptFile, KeptFileName, KeptFilesAnswer,
    KeptFilesStep,
};
use sha2::{Digest, Sha256};
use std::error::Error;
use uuid::Uuid;

/// What the agent makes of one that `owner_cid` stored, given without its owner's record: an agent
/// that takes it at all asks for that.
pub async fn offers_one(
    page: &mut Window,
    owner_cid: u64,
) -> Result<KeptFilesAnswer, Box<dyn Error>> {
    let data = b"sealed".to_vec();
    let file = KeptFile {
        name: KeptFileName::Held {
            owner_cid,
            path: "/theirs.bin".into(),
        },
        file_name: "theirs.bin".into(),
        size: data.len() as u64,
        stored_at_ms: None,
        record: None,
    };
    let step = KeptFilesStep::Take {
        file,
        offset: 0,
        sha256: Some(Sha256::digest(&data).to_vec()),
        data,
    };
    let request_id = Uuid::new_v4();
    let offered = InternalServiceRequest::KeptFiles { request_id, step };
    match asks(page, offered).await? {
        InternalServiceResponse::KeptFiles(kept) => Ok(kept.answer),
        other => Err(format!("no answer: {other:?}").into()),
    }
}
