//! The workspace server restarts under a member's tunnel (docs/plans/vpn/07 §7.10, §7.11), end to
//! end: the production server as its own process, its data kept on disk so its accounts survive; the exit
//! and the member as agents with unattended start-up files and the agent's supervisor; the
//! member's tunnel the agent's own, its helper the shipped service over a recorded machine.
//!
//! 1. The member's tunnel connects by itself, and a packet from its machine leaves by the exit.
//!    Paused for a second, or turned off and on five times, it connects again on that connection.
//! 2. The server is killed and started again. The tunnel waits for the server, spending no tries,
//!    with the kill switch's block in force on the machine for the whole gap; once the agent has
//!    signed the session in again, the agent's own dialer reaches the exit, the exit admits the
//!    member on a fresh yes, and the tunnel is connected again. No window takes part.
//! 3. A packet from the machine leaves by the exit again.
//! 4. The server comes back without its accounts and refuses the session: the agent gives it up,
//!    and the machine is put back whole though the kill switch is on.
//!
//! Controls: make `SessionBack` reopen nothing (tunnel/core_away.rs) → step 2 times out still
//! waiting; make `SessionAway` stop instead of hold → the block is lifted during the gap; take the
//! tunnel's ends with `TapEnds` (vpn/start.rs) → the paused tunnel never connects again.
#![cfg(all(feature = "vpn", unix))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_types::vpn::{VpnRetryReason, VpnState};
use std::sync::atomic::Ordering;
use std::time::Duration;
use tokio::time::timeout;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::outage::{Names, Workspace};
use vpn_workspace_exit_support::*;

const NAMES: Names = Names {
    admin: common::test_user!("olive8r"),
    exit: common::test_user!("xavier8r"),
    member: common::test_user!("mia8r"),
};
/// The agent gives a lost server ten minutes; a restarted one is back long before.
const COMES_BACK_WITHIN: Duration = Duration::from_secs(240);

fn away(state: &VpnState) -> bool {
    matches!(
        state,
        VpnState::Reconnecting {
            because: Some(VpnRetryReason::ServerAway),
            ..
        }
    )
}

#[tokio::test(flavor = "multi_thread")]
async fn a_members_tunnel_holds_its_block_while_the_server_restarts_and_returns_by_itself() {
    citadel_logging::setup_log();
    // 1. Connected by itself, and the machine's traffic leaves by the exit.
    let mut w = Workspace::connected(NAMES, SERVER_RECONNECT).await;
    w.leaves_by_the_exit().await;

    let before = w.watch.seen();
    let member = cid_of(&w.member, NAMES.member).expect("signed in");
    w.member.pause_vpn_tunnel(member, 1);
    w.watch
        .until(before, WITHIN, |s| {
            s.iter().any(|s| matches!(s, VpnState::Paused { .. }))
                && s.last() == Some(&VpnState::Connected)
        })
        .await;
    w.leaves_by_the_exit().await;

    // Off and on, fast: each tunnel waits for the last to put everything back.
    let before = w.watch.seen();
    w.member.turn_vpn_off_and_on(member, 5).await;
    w.watch
        .until(before, WITHIN, |s| s.last() == Some(&VpnState::Connected))
        .await;
    w.leaves_by_the_exit().await;

    // 2. The server restarts: the tunnel waits it out, blocked, and comes back by itself.
    let before = w.watch.seen();
    w.watch.unblocked.store(0, Ordering::Relaxed);
    w.server.restart();
    let states = w
        .watch
        .until(before, COMES_BACK_WITHIN, |s| {
            s.iter().any(away) && s.last() == Some(&VpnState::Connected)
        })
        .await;
    let first_away = states.iter().position(away).expect("waited for the server");
    assert!(
        states[..first_away]
            .iter()
            .all(|s| !matches!(s, VpnState::Reconnecting { attempt, .. } if *attempt > 0)),
        "tries were spent before the server was known to be away: {states:?}"
    );
    assert_eq!(
        w.watch.unblocked.load(Ordering::Relaxed),
        0,
        "the machine had nothing in force while the tunnel ran or waited: {states:?}"
    );

    // 3. Admitted again: the machine's traffic leaves by the exit.
    w.leaves_by_the_exit().await;

    // 4. The session is given up, and with it the tunnel: nothing of it is left on the machine.
    w.server.kill();
    std::fs::remove_dir_all(w.data.path()).unwrap();
    std::fs::create_dir(w.data.path()).unwrap();
    w.server.restart();
    let put_back = async {
        while cid_of(&w.member, NAMES.member).is_some()
            || w.helper.machine.recorded().rules.is_some()
        {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    let given_up = timeout(COMES_BACK_WITHIN, put_back).await;
    let left = w.helper.machine.recorded();
    assert!(
        given_up.is_ok(),
        "still signed in, or still blocked: {left:?}"
    );
    assert_eq!(
        (left.device, left.routes),
        (None, vec![]),
        "left on the machine"
    );
}
