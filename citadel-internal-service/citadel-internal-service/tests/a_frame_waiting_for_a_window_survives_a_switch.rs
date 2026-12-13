//! What waited on the installed agent for a window is still there after the browser's record of
//! the account comes back (docs/AGENT-HANDOVER.md, "Messages not sent yet"; kernel/handover/
//! inbox_kept.rs). A real agent's store, on disk, and a real import through the agent's kernel:
//! the record's values replace the account's whole, so without the keeping the frame is gone.

use crate::handover::{copied, lapsed, reached, records_of};
use crate::supervised::spawn_agent_for;
use crate::support::{self, expect, open, register, spawn_server, temp_store, username};
use citadel_internal_service::AGENT_SUPERVISOR;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::PageTcp;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, LeaseHolder, LeaseIntent,
};
use citadel_sdk::prelude::{AccountManager, BackendType, StackedRatchet};
use serde::Serialize;
use std::collections::HashMap;
use std::error::Error;
use std::path::Path;
use uuid::Uuid;

/// The SDK's `backend_kv_store`, where an account's own values are: no peer, and this map.
const VALUES: (u64, &str) = (0, "_INTERNAL_DATA_MAP");
const INDEX: &str = "agent:window_inbox:index";
const PEER: u64 = 99;

/// The inbox's index as the agent writes it (conversations/window_inbox.rs), field for field.
#[derive(Serialize)]
struct Index {
    next_seq: u64,
    entries: Vec<Entry>,
}
#[derive(Serialize)]
struct Entry {
    seq: u64,
    peer: u64,
    bytes: u64,
    at_ms: u64,
}

async fn accounts(
    store: &Path,
) -> Result<AccountManager<StackedRatchet, StackedRatchet>, Box<dyn Error>> {
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    Ok(AccountManager::new(backend, None, None, None).await?)
}

/// `cid`'s inbox on `store` holds one frame, `frame`, kept under number 0.
async fn one_frame_waits(store: &Path, cid: u64, frame: &[u8]) -> Result<(), Box<dyn Error>> {
    let at_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)?
        .as_millis() as u64;
    let entry = Entry {
        seq: 0,
        peer: PEER,
        bytes: frame.len() as u64,
        at_ms,
    };
    let index = bincode2::serialize(&Index {
        next_seq: 1,
        entries: vec![entry],
    })?;
    let handler = accounts(store).await?.get_persistence_handler().clone();
    for (key, value) in [("agent:window_inbox:0", frame.to_vec()), (INDEX, index)] {
        let _before = handler
            .store_byte_map_value(cid, VALUES.0, VALUES.1, key, value)
            .await?;
    }
    Ok(())
}

async fn frames_on(store: &Path, cid: u64) -> Result<Vec<Vec<u8>>, Box<dyn Error>> {
    let handler = accounts(store).await?.get_persistence_handler().clone();
    let values: HashMap<String, Vec<u8>> = handler
        .get_byte_map_values_by_key(cid, VALUES.0, VALUES.1)
        .await?;
    let mut frames: Vec<Vec<u8>> = values
        .into_iter()
        .filter(|(key, _)| key.starts_with("agent:window_inbox:") && key != INDEX)
        .map(|(_, frame)| frame)
        .collect();
    frames.sort();
    Ok(frames)
}

// Control: ports.rs taking the record without `adopt_keeping_inbox` → "mine" is gone and this fails.
#[tokio::test(flavor = "multi_thread")]
async fn a_frame_waiting_for_a_window_survives_the_browsers_record_coming_back(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let server = format!("localhost:{}", spawn_server().await?);
    let installed = temp_store();
    let (agent, process) = support::start_agent_process(&installed).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &server, &username()).await??;
    drop((sink, stream));
    process.exit().await?;

    // The browser went on from its copy and kept a frame of its own; the installed agent, stopped,
    // had kept one after that copy.
    let browsers = copied(&installed)?;
    one_frame_waits(&browsers, cid, b"theirs").await?;
    one_frame_waits(&installed, cid, b"mine").await?;
    let records = records_of(&browsers).await?;
    lapsed(&installed, LeaseHolder::InstalledAgent)?;

    // As a page reaches it: account records are handed only to an admitted page.
    let (agent, node) = spawn_agent_for::<PageTcp>(&installed, Some(AGENT_SUPERVISOR)).await?;
    let (mut sink, mut stream) = reached(agent).await?;
    let request = InternalServiceRequest::ImportAccountRecords {
        request_id: Uuid::new_v4(),
        records,
        lease: LeaseIntent::TakeLease { ttl_ms: 30_000 },
    };
    common::send(&mut sink, request).await?;
    let taken = expect(&mut stream, |r| match r {
        InternalServiceResponse::AccountRecordsImported(done) => Some(Ok(done)),
        InternalServiceResponse::HandoverFailure(failed) => Some(Err(format!("{failed:?}"))),
        _ => None,
    })
    .await??;
    drop((sink, stream));
    node.abort();

    let frames = frames_on(&installed, cid).await?;
    let _ = std::fs::remove_dir_all(&installed);
    let _ = std::fs::remove_dir_all(&browsers);
    assert!(
        !taken.written.is_empty(),
        "the browser's record was newer, and taken"
    );
    assert_eq!(
        frames,
        [b"mine".to_vec(), b"theirs".to_vec()],
        "both frames wait, once each"
    );
    Ok(())
}
