//! A device paired by its agent's own requests turns push on with its own certificate, and the
//! workspace server stores the registration. Real agents, a real server node and kernel; only
//! the push host is the test's, and the drop box is a map.
//!
//! - The joined device offered its wake key in the join, so its certificate names it, and the
//!   primary gave the server the account's identity when it approved the device: stored.
//!   Control: drop `publish_identity` from approve.rs (agent) → "set up on this server first".
//! - A device that joined without offering a wake key holds a certificate naming none, and its
//!   registration is refused. (The negative control of the first: the same flow, no wake key.)

use citadel_internal_service_test_common as agents;
use citadel_workspace_types::WorkspaceProtocolResponse as Answer;
use common::push_agents_test_utils::{
    make_member, register, spawn_agent, start_push_server, End, RecordingPush,
};
use common::push_device_requests_test_utils::{certificate, push, registration};
use common::push_pairing_test_utils::{pair, wake_key};
use std::error::Error;
use std::sync::Arc;

const PHONE_WAKE: u8 = 0x31;

/// Alice's laptop registered and a member, and her phone paired to it offering `wake`. The
/// stores and the laptop's window live as long as this does.
struct Paired {
    host: Arc<RecordingPush>,
    phone: End,
    phone_id: String,
    _kept: (tempfile::TempDir, tempfile::TempDir, End),
}

async fn paired(wake: Option<&[u8]>) -> Result<Paired, Box<dyn Error>> {
    agents::setup_log();
    let host = Arc::new(RecordingPush::default());
    let (server, kernel) = start_push_server(host.clone()).await?;
    let (laptop_store, phone_store) = (tempfile::tempdir()?, tempfile::tempdir()?);
    let mut laptop = spawn_agent(laptop_store.path()).await?;
    register(&mut laptop, &server, "alice").await?;
    make_member(&kernel, "alice").await;
    let mut phone = spawn_agent(phone_store.path()).await?;
    let phone_id = pair(&mut laptop, &mut phone, wake).await??;
    Ok(Paired {
        host,
        phone,
        phone_id,
        _kept: (laptop_store, phone_store, laptop),
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_paired_device_registers_the_wake_key_it_offered() -> Result<(), Box<dyn Error>> {
    let Paired {
        host,
        mut phone,
        phone_id,
        _kept,
    } = paired(Some(&wake_key(PHONE_WAKE))).await?;
    let cert = certificate(&mut phone).await??;
    assert_eq!(
        cert.device_id_hex, phone_id,
        "the certificate is the joined device's"
    );
    let answer = push(&mut phone, registration(&cert, &wake_key(PHONE_WAKE))).await?;
    assert!(
        matches!(&answer, Answer::PushTargetRegistered { device_id } if *device_id == phone_id),
        "{answer:?}"
    );
    assert_eq!(host.devices("alice"), vec![phone_id]);
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_device_that_joined_without_its_wake_key_is_refused() -> Result<(), Box<dyn Error>> {
    let Paired {
        host,
        mut phone,
        _kept,
        ..
    } = paired(None).await?;
    let cert = certificate(&mut phone).await??;
    let answer = push(&mut phone, registration(&cert, &wake_key(PHONE_WAKE))).await?;
    assert!(
        matches!(&answer, Answer::PushUnavailable { reason } if reason.contains("wake key")),
        "{answer:?}"
    );
    assert!(host.devices("alice").is_empty());
    Ok(())
}
