//! A session keeps the path policy its server sent at sign-in, which alone decides whether VPN
//! traffic may ride our relays (kernel/datagram_pair_io). A reconnect takes the server's policy
//! anew: one an admin changed while the link was down never stays behind.
//!
//! The session's policy is forgotten before the link is cut, standing in for a stale one: after
//! the reconnect it is the server's again. Control: drop the refresh in reconnect/link.rs's
//! `put_link` → the session still holds none after the reconnect, and this fails.

use crate::reconnect;
use crate::support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::browser_caller::OwnTcp;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::prelude::*;
use reconnect::Proxy;
use std::error::Error;
use support::{expect, open, register, temp_store, username};

#[tokio::test]
async fn a_reconnect_takes_the_servers_current_policy() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) = common::server_info_holding_no_session::<StackedRatchet>();
    tokio::spawn(server);
    let proxy = Proxy::start(server_addr).await?;
    let store = temp_store();
    let (agent, _node, kept) =
        support::spawn_agent_healing_once_kept::<OwnTcp>(&store, SERVER_RECONNECT).await?;
    let (mut sink, mut stream) = open(agent).await?;
    let cid = register(&mut sink, &mut stream, &proxy.addr.to_string(), &username()).await??;
    let sent = kept.server_policy_of(cid);
    assert!(sent.is_some(), "the test server sends a policy at sign-in");

    kept.forget_server_policy(cid);
    proxy.sever();
    expect(&mut stream, |response| match response {
        InternalServiceResponse::ServerReconnected(r) if r.cid == cid => Some(()),
        _ => None,
    })
    .await?;
    assert_eq!(
        kept.server_policy_of(cid),
        sent,
        "the reconnect took the policy"
    );
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
