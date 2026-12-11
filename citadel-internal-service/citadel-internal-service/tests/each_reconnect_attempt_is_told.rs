//! While the agent signs a dropped session in again, its windows are told each attempt that
//! failed, why, and how long until the next one; then that the session is back. The proxy
//! refuses every dial at first, so the attempts fail for real, and lets the third one through.

use crate::reconnect;
use crate::support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceResponse, RetryReason, RetryTarget, SupervisorNotification, SupervisorState,
};
use citadel_sdk::prelude::*;
use reconnect::Proxy;
use std::error::Error;
use support::{expect, open, register, spawn_agent_healing_once, temp_store, username};

/// An attempt as the windows heard it: its number, the state, why, and the wait to the next.
type Told = (
    Option<u32>,
    SupervisorState,
    Option<RetryReason>,
    Option<u32>,
);

fn told(n: &SupervisorNotification) -> Told {
    (n.attempt, n.state, n.reason, n.next_retry_ms)
}

fn wait_ms(attempt: u32) -> Option<u32> {
    u32::try_from(SERVER_RECONNECT.delay_before(attempt).as_millis()).ok()
}

#[tokio::test]
async fn each_failed_attempt_is_told_with_its_wait_then_the_return() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) = common::server_info_holding_no_session::<StackedRatchet>();
    tokio::spawn(server);
    let proxy = Proxy::start(server_addr).await?;
    let store = temp_store();
    let (agent, _node) = spawn_agent_healing_once(&store, SERVER_RECONNECT).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &proxy.addr.to_string(), &username()).await??;

    proxy.refuse(true);
    proxy.sever();
    let mut heard: Vec<Told> = Vec::new();
    expect(&mut stream, |response| match response {
        InternalServiceResponse::SupervisorNotification(n)
            if n.cid == cid && n.retrying == Some(RetryTarget::ServerSignIn) =>
        {
            heard.push(told(&n));
            if n.attempt == Some(2) {
                proxy.refuse(false);
            }
            None
        }
        InternalServiceResponse::ServerReconnected(r) if r.cid == cid => Some(()),
        _ => None,
    })
    .await
    .map_err(|e| format!("heard {heard:?}: {e}"))?;
    // The "back" notice is sent right after the reconnect is installed: read up to it.
    if heard.last().map(|t| t.1) != Some(SupervisorState::Healed) {
        expect(&mut stream, |response| match response {
            InternalServiceResponse::SupervisorNotification(n)
                if n.cid == cid && n.retrying == Some(RetryTarget::ServerSignIn) =>
            {
                heard.push(told(&n));
                Some(())
            }
            _ => None,
        })
        .await?;
    }

    let refused = Some(RetryReason::Unreachable);
    assert_eq!(
        heard,
        vec![
            (Some(1), SupervisorState::Degraded, refused, wait_ms(1)),
            (Some(2), SupervisorState::Degraded, refused, wait_ms(2)),
            (Some(3), SupervisorState::Healed, None, None),
        ]
    );
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
