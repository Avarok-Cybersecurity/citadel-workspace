//! A person turns the VPN off on the page while the agent cannot write to its store
//! (docs/plans/vpn/24): it goes off all the same, the helper keeps the word, and an agent that
//! starts later, whose settings on disk still say that VPN is on, makes no tunnel and shows it as
//! off. The helper is the shipped service over a recorded machine.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-linux.yml and vpn-full-tunnel.yml run the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::SERVER_RECONNECT;
use vpn_workspace_exit_support::not_saved::{
    set, stays_off_at_the_next_start, with_vpn_on, Unwritable,
};
use vpn_workspace_exit_support::outage::{Ground, Names};

const NAMES: Names = Names {
    admin: common::test_user!("olive7u"),
    exit: common::test_user!("xavier7u"),
    member: common::test_user!("mia7u"),
};

#[tokio::test(flavor = "multi_thread")]
async fn an_off_that_was_not_saved_is_off_and_stays_off_after_a_restart() {
    citadel_logging::setup_log();
    let ground = Ground::ready(&NAMES, SERVER_RECONNECT).await;
    let (mut person, exit) = with_vpn_on(&ground, &NAMES).await;

    let store = Unwritable::of(ground.stores.1.path());
    let off = set(&mut person, exit, false).await;
    assert!(!off.settings.enabled, "off is off: {off:?}");
    assert!(!off.may_come_back, "the helper has it on disk: {off:?}");
    let left = ground.helper.machine.recorded();
    assert_eq!((left.rules, left.device), (None, None), "put back");
    person.leaves().await;
    drop(store);

    stays_off_at_the_next_start(&ground, &NAMES, &ground.helper).await;
}
