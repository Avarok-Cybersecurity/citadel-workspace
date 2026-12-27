//! A person's kill switch blocks while their workspace is unreachable, and the agent gives the
//! session up before the ten minutes are over: the block stays, its end time with it, and nobody
//! is told that it ended (docs/plans/vpn/24 §24.3). A page with no account ends it then, and not
//! while the account is signed in here.
//!
//! Control: drop the tunnel with its session (`vpn_tunnels` cleared in reconnect/report.rs) and
//! it is not there after the give-up; and leave the signed-in check out of `block::end`
//! (kernel/vpn/block.rs) and the first page's ask lifts it.
#![cfg(feature = "vpn")]

use crate::reconnect::Proxy;
use crate::support::{expect, open, register, spawn_agent_healing_once_kept, temp_store, username};

use citadel_internal_service::{ReconnectPolicy, SERVER_RECONNECT};
use citadel_internal_service_connector::connector::{WrappedSink, WrappedStream};
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, NoticeKind, VpnBlockFailureReason,
};
use citadel_sdk::prelude::*;
use std::error::Error;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const QUICK: ReconnectPolicy = ReconnectPolicy {
    first_delay: Duration::from_millis(500),
    max_delay: Duration::from_secs(1),
    give_up_after: Duration::from_secs(3),
    attempt_timeout: Duration::from_secs(5),
    ..SERVER_RECONNECT
};

#[tokio::test]
async fn a_give_up_leaves_a_persons_block_and_its_end() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) = common::server_info_holding_no_session::<StackedRatchet>();
    tokio::spawn(server);
    let proxy = Proxy::start(server_addr).await?;
    let store = temp_store();
    let (addr, _node, agent) = spawn_agent_healing_once_kept(&store, QUICK, true).await?;
    let (mut app_sink, mut app) = open(addr).await?;
    let subscribe = InternalServiceRequest::NoticeSubscribe {
        request_id: Uuid::new_v4(),
        token: common::TEST_NOTICE_TOKEN.into(),
    };
    common::send(&mut app_sink, subscribe).await?;
    // Refused, it would hear no notice whatever happened.
    expect(&mut app, |response| match response {
        InternalServiceResponse::NoticeRows(_) => Some(()),
        _ => None,
    })
    .await?;

    let (mut sink, mut stream) = open(addr).await?;
    let name = username();
    let cid = register(&mut sink, &mut stream, &proxy.addr.to_string(), &name).await??;
    agent.block_with_a_vpn_tunnel(cid).await;
    let (mut page_sink, mut page) = open(addr).await?;
    let refused = ends_the_block(&mut page_sink, &mut page).await?;
    assert_eq!(refused, Err(VpnBlockFailureReason::InUseHere));
    assert_eq!(agent.vpn_block_of(cid).map(|b| b.0), Some(Some(true)));
    proxy.refuse(true);
    proxy.sever();

    expect(&mut stream, |response| match response {
        InternalServiceResponse::ServerReconnectFailed(failed) => Some(failed),
        _ => None,
    })
    .await?;
    let (blocking, ends) = agent.vpn_block_of(cid).expect("the tunnel is there");
    assert_eq!(blocking, Some(true));
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64;
    let left = ends.expect("the workspace is away") - now;
    assert!((500_000..=600_000).contains(&left), "{left} ms left");
    let ended = |response| match response {
        InternalServiceResponse::NativeNotice(notice) => {
            (notice.kind == NoticeKind::VpnTurnedOff).then_some(notice)
        }
        _ => None,
    };
    let told = tokio::time::timeout(Duration::from_secs(2), expect(&mut app, ended)).await;
    assert!(
        told.is_err(),
        "told that a block ended which stands: {told:?}"
    );
    assert_eq!(ends_the_block(&mut page_sink, &mut page).await?, Ok(false));
    assert_eq!(agent.vpn_block_of(cid).map(|b| b.0), Some(Some(false)));
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}

/// Where the agent admits a connection without knowing whose it is, another person of the computer
/// may be behind it: the block stays, the page is told why, and it may still see that it is there.
/// Control: leave the check out of `requests/vpn_block.rs`, and the block is ended or asked for.
#[tokio::test]
async fn a_connection_of_an_unknown_user_ends_no_block() -> Result<(), Box<dyn Error>> {
    common::setup_log();
    let (server, server_addr) = common::server_info_holding_no_session::<StackedRatchet>();
    tokio::spawn(server);
    let store = temp_store();
    let (addr, _node, agent) = spawn_agent_healing_once_kept(&store, QUICK, false).await?;
    let (mut sink, mut stream) = open(addr).await?;
    let (server, name) = (server_addr.to_string(), username());
    let cid = register(&mut sink, &mut stream, &server, &name).await??;
    agent.block_with_a_vpn_tunnel(cid).await;
    let (mut page_sink, mut page) = open(addr).await?;
    let refused = ends_the_block(&mut page_sink, &mut page).await?;
    assert_eq!(refused, Err(VpnBlockFailureReason::UserNotChecked));
    assert_eq!(agent.vpn_block_of(cid).map(|b| b.0), Some(Some(true)));
    let request_id = Uuid::new_v4();
    common::send(
        &mut page_sink,
        InternalServiceRequest::GetVpnBlock { request_id },
    )
    .await?;
    let blocked = expect(&mut page, |response| match response {
        InternalServiceResponse::VpnBlock(block) => Some(block.blocked),
        _ => None,
    });
    assert!(blocked.await?, "it is seen");
    let _ = std::fs::remove_dir_all(&store);
    Ok(())
}

/// Asks as a page with no account does: whether it still blocks, or why it was refused.
async fn ends_the_block(
    sink: &mut WrappedSink<TcpIOInterface>,
    stream: &mut WrappedStream<TcpIOInterface>,
) -> Result<Result<bool, VpnBlockFailureReason>, Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    common::send(sink, InternalServiceRequest::EndVpnBlock { request_id }).await?;
    expect(stream, |response| match response {
        InternalServiceResponse::VpnBlock(block) => Some(Ok(block.blocked)),
        InternalServiceResponse::VpnBlockFailure(failure) => Some(Err(failure.reason)),
        _ => None,
    })
    .await
}
