//! The workspace's own server as a member's VPN exit (docs/plans/vpn/07 §7.8, §7.12), end to end:
//! the production server with its `[vpn_exit]`, and a member's real agent signed in by a window.
//! Only the exit's device and firewall are memory: the root jobs test those.
//!
//! 1. The agent keeps the datagram channel to its own server: the member asks over it, is granted,
//!    and a packet leaves by the server's egress.
//! 2. The admin makes the member a guest: the server closes the tunnel, NotForYou.
//!
//! Control: drop the channel at sign-in (kernel/sign_in/mod.rs, `open`) -> step 1 times out.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service_test_common::stored_agent::register_from_store;
use citadel_sdk::vpn::citadel_vpn::{Ask as AskFrame, CloseReason, RecordsChoice, Want, Wish};
use citadel_sdk::vpn::{open, Wishes};
use citadel_workspace_types::roles::GUEST_ROLE_ID;
use futures::SinkExt;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::admin::{ask, Ask};
use vpn_workspace_exit_support::own_server::{own_server, OWN_SERVER};
use vpn_workspace_exit_support::person::{nobody_signed_in, signs_in};
use vpn_workspace_exit_support::*;

const ADMIN: &str = common::test_user!("olive1o");
const MEMBER: &str = common::test_user!("mia1o");

#[tokio::test(flavor = "multi_thread")]
async fn a_members_traffic_leaves_by_its_own_server_until_its_role_changes() {
    citadel_logging::setup_log();
    let server = own_server(ADMIN).await;
    let store = tempfile::tempdir().unwrap();
    register_from_store(store.path(), server.addr, MEMBER, password(MEMBER))
        .await
        .unwrap();
    let mut person = nobody_signed_in(store.path(), store.path().join("no-helper.sock")).await;
    signs_in(&mut person, server.addr, MEMBER).await;

    let mut ends = timeout(WITHIN, ends_to(&person.agent, MEMBER, OWN_SERVER))
        .await
        .expect("the agent has the VPN datagrams of its own server");
    let wishes = Wishes::always(Wish {
        ask: AskFrame {
            want: Want::Everything,
            records: RecordsChoice::ServerSetting,
            round: 0,
        },
        agreed: None,
    });
    let grant = timeout(WITHIN, open(&mut ends, wishes))
        .await
        .expect("answered in time")
        .expect("the server granted the member");
    let (v4, _) = grant.v4.expect("a v4 address from the pool");
    ends.1.send(udp_from(v4)).await.unwrap();
    let out = timeout(WITHIN, server.egress.next_sent())
        .await
        .expect("sent out");
    assert_eq!(&out.0[12..20], &[v4.octets(), [1, 1, 1, 1]].concat()[..]);

    ask(&server.admin, Ask::Role(MEMBER, GUEST_ROLE_ID)).await;
    let reason = timeout(WITHIN, closed(&mut ends.0))
        .await
        .expect("closed in time");
    assert_eq!(reason, Some(CloseReason::NotForYou));
}
