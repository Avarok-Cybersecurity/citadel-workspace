//! A person's kill switch blocks while their workspace is unreachable. When the agent gives the
//! session up, the tunnel ends with it and traffic goes out without the VPN: the menu-bar app is
//! told, with no window open.
//!
//! Control: drop `ended_notice::on_give_up` from reconnect/report.rs and no notice comes.
#![cfg(feature = "vpn")]

use crate::reconnect::Proxy;
use crate::support::{expect, open, register, spawn_agent_healing_once_kept, temp_store, username};

use citadel_internal_service::{ReconnectPolicy, SERVER_RECONNECT};
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse, NoticeKind};
use citadel_sdk::prelude::*;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

const QUICK: ReconnectPolicy = ReconnectPolicy {
    first_delay: Duration::from_millis(500),
    max_delay: Duration::from_secs(1),
    give_up_after: Duration::from_secs(3),
    attempt_timeout: Duration::from_secs(5),
    ..SERVER_RECONNECT
};

#[tokio::test]
async fn a_give_up_that_ends_a_persons_block_is_noticed() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) = common::server_info_holding_no_session::<StackedRatchet>();
    tokio::spawn(server);
    let proxy = Proxy::start(server_addr).await?;
    let store = temp_store();
    let (addr, _node, agent) = spawn_agent_healing_once_kept(&store, QUICK).await?;
    let (mut app_sink, mut app) = open(addr).await?;
    let subscribe = InternalServiceRequest::NoticeSubscribe {
        request_id: Uuid::new_v4(),
        token: common::TEST_NOTICE_TOKEN.into(),
    };
    common::send(&mut app_sink, subscribe).await?;

    let (mut sink, mut stream) = open(addr).await?;
    let name = username();
    let cid = register(&mut sink, &mut stream, &proxy.addr.to_string(), &name).await??;
    assert!(agent.block_with_a_vpn_tunnel(cid));
    proxy.refuse(true);
    proxy.sever();

    let notice = expect(&mut app, |response| match response {
        InternalServiceResponse::NativeNotice(notice) => Some(notice),
        _ => None,
    })
    .await?;
    assert_eq!((notice.cid, notice.kind), (cid, NoticeKind::VpnTurnedOff));
    assert!(
        notice.body.starts_with("You were signed out of ")
            && notice.body.ends_with(". Blocking has ended."),
        "{notice:?}"
    );
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}
