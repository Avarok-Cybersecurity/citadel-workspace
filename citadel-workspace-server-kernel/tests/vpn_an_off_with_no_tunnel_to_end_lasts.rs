//! A person turns the VPN off while the agent cannot write to its store and the helper has made no
//! tunnel of theirs, so nothing ends that it could tell of (docs/plans/vpn/24): it is asked to keep
//! the word, and the agent that starts next leaves the VPN off.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-linux.yml and vpn-full-tunnel.yml run the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::SERVER_RECONNECT;
use vpn_workspace_exit_support::member_machine::helper;
use vpn_workspace_exit_support::not_saved::{
    set, stays_off_at_the_next_start, with_vpn_on, Unwritable,
};
use vpn_workspace_exit_support::outage::{Ground, Names};
use vpn_workspace_exit_support::person::signed_in_over;

const NAMES: Names = Names {
    admin: common::test_user!("olive7v"),
    exit: common::test_user!("xavier7v"),
    member: common::test_user!("mia7v"),
};

#[tokio::test(flavor = "multi_thread")]
async fn an_off_with_no_tunnel_to_end_stays_off_after_a_restart_too() {
    citadel_logging::setup_log();
    let ground = Ground::ready(&NAMES, SERVER_RECONNECT).await;
    let (person, exit) = with_vpn_on(&ground, &NAMES).await;
    person.leaves().await;

    let (later, run) = (helper(), tempfile::tempdir().unwrap());
    let socket = run.path().join("helper.sock");
    let mut person = signed_in_over(&ground, &NAMES, socket.clone()).await;
    let store = Unwritable::of(ground.stores.1.path());
    std::os::unix::fs::symlink(&later.socket, &socket).unwrap();
    let off = set(&mut person, exit, false).await;
    assert_eq!((off.settings.enabled, off.may_come_back), (false, false));
    assert_eq!(later.machine.recorded().rules, None, "no tunnel was made");
    person.leaves().await;
    drop(store);

    stays_off_at_the_next_start(&ground, &NAMES, &later).await;
}
