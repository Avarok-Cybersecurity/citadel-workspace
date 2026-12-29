//! A member turns the VPN on with an exit its account never met (docs/plans/vpn/03 §3.9), end to
//! end: the production server as its own process, the exit an agent with an unattended start-up
//! file, the member's agent a person's, signed in by a window, with no start-up file. The
//! member's helper is the shipped service over a recorded machine.
//!
//! 1. The VPN is turned on with the workspace's server: the agent registers the account with it,
//!    connects, and a packet from the member's machine leaves by the exit.
//! 2. Off and on five times, then paused and resumed: a packet leaves by the exit after each.
//! 3. Off until the exit serves and tells the account no more, then on over the same connection:
//!    a packet leaves by the exit.
//!
//! Controls: want the server without registering (vpn/meet.rs) → step 1 times out; ask for it
//! only once it is vetted (vpn/start.rs) → the same; take the tunnel's ends with `TapEnds`
//! (vpn/start.rs) → step 2 times out; stop for good where the node's `Hello` has no offer
//! (vpn/usable.rs) → step 3 times out.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-linux.yml and vpn-full-tunnel.yml run the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_types::vpn::VpnState;
use std::time::Duration;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::cid_of;
use vpn_workspace_exit_support::member_machine::Watch;
use vpn_workspace_exit_support::outage::{leaves_by_the_exit, Ground, Names};
use vpn_workspace_exit_support::person::signed_in;

/// Longer than an exit serves an account that asks no more (`FIRST_WORD_WAITS`), with its word to
/// the member after it.
const LET_GO: Duration = Duration::from_secs(8);

const NAMES: Names = Names {
    admin: common::test_user!("olive3m"),
    exit: common::test_user!("xavier3m"),
    member: common::test_user!("mia3m"),
};

fn connected(states: &[VpnState]) -> bool {
    states.last() == Some(&VpnState::Connected)
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_that_never_met_the_exit_turns_the_vpn_on_and_its_traffic_leaves_there() {
    citadel_logging::setup_log();
    let ground = Ground::ready(&NAMES, SERVER_RECONNECT).await;
    let exit = cid_of(&ground.exit, NAMES.exit).expect("signed in");
    let person = signed_in(&ground, &NAMES).await;
    let (member, me) = (&person.agent, person.cid);

    // 1. Turned on by the person, and the exit is reached.
    member.turn_vpn_on(me, exit, true).await;
    let watch = Watch::start(member.clone(), me, ground.helper.machine.clone());
    watch.until(0, WITHIN, connected).await;
    leaves_by_the_exit(&ground.helper, &ground.egress).await;

    // 2. Off and on, and paused, over the same connection.
    for _ in 0..5 {
        let opened = ground.helper.machine.opened();
        member.turn_vpn_off_and_on(me, 1).await;
        ground.helper.runs_anew(member, me, opened).await;
        leaves_by_the_exit(&ground.helper, &ground.egress).await;
    }
    let before = watch.seen();
    member.pause_vpn_tunnel(me, 1);
    watch
        .until(before, WITHIN, |states| {
            let paused = |state: &VpnState| matches!(state, VpnState::Paused { .. });
            states.iter().any(paused) && connected(states)
        })
        .await;
    leaves_by_the_exit(&ground.helper, &ground.egress).await;

    // 3. Off for a while.
    let opened = ground.helper.machine.opened();
    member.turn_vpn_off(me).await;
    tokio::time::sleep(LET_GO).await;
    member.turn_vpn_on(me, exit, true).await;
    ground.helper.runs_anew(member, me, opened).await;
    leaves_by_the_exit(&ground.helper, &ground.egress).await;
}
