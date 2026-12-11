//! A device is listed for its account as soon as it signs in, before any message or mailbox
//! request: its peers' rosters, and so every message sent to the account, reach it from then on.
//!
//! Control: skip `publish_at_sign_in` in `host_ilm_for` → the server lists no device.

use crate::agent_mailbox;
use crate::support;

use agent_mailbox::*;
use citadel_internal_service_test_common as common;
use citadel_multipath::server::MailboxStore;
use citadel_multipath::Cid;
use std::error::Error;
use std::time::Duration;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_device_that_signed_in_once_is_listed_before_any_message_is_sent(
) -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, svc) = spawn_mailbox_server().await?;
    let (agent, _task) = spawn_messenger_agent(&support::temp_store(), &Kept::fresh()).await?;
    let mut alice = end_at(agent).await?;
    alice.cid = support::register(&mut alice.sink, &mut alice.stream, &server, "alice").await??;

    let mut listed = Vec::new();
    for _ in 0..40 {
        listed = svc
            .store
            .devices(Cid(alice.cid))
            .await
            .map_err(|e| format!("{e:?}"))?;
        if !listed.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    assert_eq!(listed.len(), 1, "the device signed in and was never listed");
    Ok(())
}
