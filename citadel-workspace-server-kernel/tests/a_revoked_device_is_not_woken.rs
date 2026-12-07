//! A device the account revokes is no longer woken: the primary publishes its list, the server
//! node reports `NodeResult::DevicesRevoked` to the kernel, and the kernel removes that device's
//! push target from the host. A new message then wakes the devices left, not the revoked one.
//! Real agents, a real server node and kernel; the push host records every wake it sends.
//!
//! Control: in async_kernel.rs, ignore `NodeResult::DevicesRevoked` (drop the
//! `forget_revoked_devices` call) → the phone keeps its target and is woken.

use citadel_internal_service_test_common as agents;
use citadel_workspace_types::WorkspaceProtocolResponse as Answer;
use common::push_agents_test_utils::{
    make_member, register, spawn_agent, start_push_server, RecordingPush,
};
use common::push_device_requests_test_utils::{certificate, certify, push, registration, revoke};
use common::push_pairing_test_utils::{pair, sign_in, sign_out, wake_key};
use std::error::Error;
use std::sync::Arc;
use std::time::Duration;

const LAPTOP_WAKE: u8 = 0x32;
const PHONE_WAKE: u8 = 0x31;

fn registered(answer: Answer) -> Result<String, Box<dyn Error>> {
    match answer {
        Answer::PushTargetRegistered { device_id } => Ok(device_id),
        other => Err(format!("not registered: {other:?}").into()),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_revoked_devices_target_goes_and_only_the_others_are_woken() -> Result<(), Box<dyn Error>>
{
    agents::setup_log();
    let host = Arc::new(RecordingPush::default());
    let (server, kernel) = start_push_server(host.clone()).await?;
    let (laptop_store, phone_store) = (tempfile::tempdir()?, tempfile::tempdir()?);
    let mut laptop = spawn_agent(laptop_store.path()).await?;
    register(&mut laptop, &server, "alice").await?;
    make_member(&kernel, "alice").await;

    let own = certify(&mut laptop, &wake_key(LAPTOP_WAKE)).await??;
    let answer = push(&mut laptop, registration(&own, &wake_key(LAPTOP_WAKE))).await?;
    let laptop_id = registered(answer)?;
    let mut phone = spawn_agent(phone_store.path()).await?;
    let phone_id = pair(&mut laptop, &mut phone, Some(&wake_key(PHONE_WAKE))).await??;
    let cert = certificate(&mut phone).await??;
    let answer = push(&mut phone, registration(&cert, &wake_key(PHONE_WAKE))).await?;
    assert_eq!(registered(answer)?, phone_id);
    let mut both = vec![laptop_id.clone(), phone_id.clone()];
    both.sort();
    assert_eq!(host.devices("alice"), both, "both devices hold a target");

    sign_out(&mut phone).await?;
    sign_in(&mut laptop, &server, "alice").await??;
    let revoked = revoke(&mut laptop, &phone_id).await??;
    assert!(revoked.published, "{:?}", revoked.not_published);
    for _ in 0..50 {
        if host.devices("alice") == vec![laptop_id.clone()] {
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    assert_eq!(
        host.devices("alice"),
        vec![laptop_id.clone()],
        "the revoked device's target is gone"
    );
    assert_eq!(
        host.new_message_for("alice"),
        vec![laptop_id],
        "only the device left is woken"
    );
    Ok(())
}
