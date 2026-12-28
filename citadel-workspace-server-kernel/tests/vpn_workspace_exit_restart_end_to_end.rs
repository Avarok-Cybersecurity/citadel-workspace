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
//!    and the block stays, to end ten minutes after the server was lost.
//!
//! Controls: make `SessionBack` reopen nothing (tunnel/core_away.rs) → step 2 times out still
//! waiting; make `SessionAway` stop where it holds → the block is lifted during the gap; take the
//! tunnel's ends with `TapEnds` (vpn/start.rs) → the paused tunnel never connects again.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-linux.yml and vpn-full-tunnel.yml run the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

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

/// A try that failed with no reason known. The exit may lose the server before the member does,
/// and then says that it could not check. A connected tunnel whose own connection is making a path
/// has no next try to wait for: `next_try_ms` is 0, and nothing was tried again.
fn spent(state: &VpnState) -> bool {
    matches!(
        state,
        VpnState::Reconnecting { next_try_ms, because, .. }
            if *next_try_ms > 0 && *because != Some(VpnRetryReason::CouldNotCheck)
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

    // Off and on, fast: the last tunnel is put back before the next is applied.
    let opened = w.helper.machine.opened();
    w.member.turn_vpn_off_and_on(member, 5).await;
    w.helper.runs_anew(&w.member, member, opened).await;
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
        states[..first_away].iter().all(|s| !spent(s)),
        "tries were spent before the server was known to be away: {states:?}"
    );
    assert_eq!(
        w.watch.unblocked.load(Ordering::Relaxed),
        0,
        "the machine had nothing in force while the tunnel ran or waited: {states:?}"
    );

    // 3. Admitted again: the machine's traffic leaves by the exit.
    w.leaves_by_the_exit().await;

    // 4. The session is given up: the block stays, and ends ten minutes after the server went.
    w.server.kill();
    let killed = now_ms();
    std::fs::remove_dir_all(w.data.path()).unwrap();
    std::fs::create_dir(w.data.path()).unwrap();
    w.server.restart();
    let given_up = async {
        while cid_of(&w.member, NAMES.member).is_some() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    let given_up = timeout(COMES_BACK_WITHIN, given_up).await;
    assert!(given_up.is_ok(), "still signed in");
    let left = w.helper.machine.recorded();
    assert!(left.rules.is_some(), "the block went with the session");
    let (blocking, ends) = w.member.vpn_block_of(member).expect("the tunnel is there");
    assert_eq!(blocking, Some(true));
    let ends = ends.expect("the workspace is away");
    let limit = killed + 600_000;
    assert!(ends.abs_diff(limit) < 90_000, "{ends}, not about {limit}");
}

fn now_ms() -> u64 {
    let since = std::time::UNIX_EPOCH.elapsed().unwrap();
    since.as_millis() as u64
}
