//! The workspace server lost and back, through the shell: while away the helper blocks, and once
//! the session is back the tunnel asks the account's dialer for its server and opens on the new
//! connection by itself.

use super::fake_helper::*;
use super::fakes::*;
use super::rig::*;
use super::*;
use crate::kernel::vpn::tunnel::agent_ports::Reaching;
use citadel_internal_service_types::vpn::VpnRetryReason;
use citadel_vpn_helper_client::wire::Workspace;
use futures::channel::mpsc::unbounded;

const AWAY: VpnState = VpnState::Reconnecting {
    attempt: 0,
    next_try_ms: 0,
    because: Some(VpnRetryReason::ServerAway),
};
const HELD: Made = Made::Hold(Workspace::Away { for_secs: 0 });

#[tokio::test]
async fn the_block_holds_while_the_session_is_away_and_the_tunnel_returns_on_a_new_connection() {
    let (reach, mut reached) = unbounded();
    let current = Current::default();
    let ends = Reaching {
        ends: current.clone(),
        reach: Box::new(move |server| {
            let _ = reach.unbounded_send(server);
        }),
    };
    let mut r = rig_with(true, current, ends);
    let up = r.connected().await;
    r.ask(Ask::SessionAway);
    r.reaches(AWAY).await;
    r.until("blocking", |s| s.blocking == Some(true)).await;
    r.until("its end", |s| s.block_ends_utc_ms == Some(601_000))
        .await;
    drop(up);
    assert!(reached.try_recv().is_err(), "nobody dialled while away");
    r.ask(Ask::SessionBack);
    assert_eq!(next(&mut reached).await, EXIT, "its dialer is asked");
    let _again = r.exit_grants().await;
    assert_eq!(next(&mut r.calls).await, HELD);
    assert_eq!(next(&mut r.calls).await, Made::Hold(Workspace::There));
    assert!(matches!(next(&mut r.calls).await, Made::Apply { .. }));
    assert!(r.machine.lock().in_force);
}

/// The server still holds the dropped session, so the agent keeps trying: the block ends anyway.
/// Control: take no news of the helper, and the page goes on saying that it blocks.
#[tokio::test(start_paused = true)]
async fn the_block_ends_at_ten_minutes_and_the_person_is_told() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    r.ask(Ask::SessionAway);
    r.reaches(AWAY).await;
    r.pass(598).await;
    assert_eq!(r.status.borrow().state, AWAY, "just under");
    assert_eq!(r.calls_so_far(), [HELD]);
    assert!(r.told.lock().is_empty());
    r.pass(3).await;
    r.reaches(VpnState::Stopped(VpnStopReason::WorkspaceAway))
        .await;
    r.until("open again", |s| s.blocking == Some(false)).await;
    assert_eq!(
        r.calls_so_far(),
        [],
        "the helper did it, and nothing blocks again"
    );
    assert_eq!(*r.told.lock(), [VpnStopReason::WorkspaceAway]);
}

/// The owner's rule: with the workspace up, no time ends the block. The exit returns after an
/// hour, and the tunnel with it.
/// Control: end the tries, or start the clock without an absence, and it fails.
#[tokio::test(start_paused = true)]
async fn an_exit_gone_for_an_hour_is_blocked_all_along_and_found_again() {
    let mut r = rig(true);
    drop(r.connected().await);
    r.pass(120).await;
    r.reaches(VpnState::Blocked).await;
    r.pass(3_600).await;
    assert_eq!(r.status.borrow().state, VpnState::Blocked);
    assert_eq!(r.status.borrow().block_ends_utc_ms, None);
    assert_eq!(r.calls_so_far(), [Made::Hold(Workspace::There)]);
    let mut exit = r.current.connects();
    // Longer than the longest wait between two tries.
    r.pass(21).await;
    r.grants(&mut exit).await;
    r.reaches(VpnState::Connected).await;
}

/// The person's first switch-on with the kill switch on, and the server never answers: at no
/// moment is it said to be blocked, the helper is asked for nothing, and it ends by saying why.
/// Control: never give up, and it goes on trying without a word of why.
#[tokio::test(start_paused = true)]
async fn a_first_start_no_server_answers_is_never_blocked_and_says_why_it_stopped() {
    let mut r = rig(true);
    let mut seen = r.status.clone();
    let watching = tokio::spawn(async move {
        let mut all = vec![];
        while seen.changed().await.is_ok() {
            let now = seen.borrow_and_update().clone();
            all.push((now.state, now.blocking));
        }
        all
    });
    r.ask(Ask::TurnOn { server: EXIT });
    r.pass(120).await;
    let could_not = VpnState::Stopped(VpnStopReason::CouldNotStart);
    assert_eq!(r.status.borrow().state, could_not);
    assert_eq!(r.calls_so_far(), [], "nothing was asked of the helper");
    assert!(!r.machine.lock().in_force);
    drop(r.asks);
    let all = watching.await.unwrap();
    assert!(all.len() > 5, "every try was seen: {all:?}");
    for said in all {
        let open = said.0 != VpnState::Blocked && said.1 == Some(false);
        assert!(open, "{said:?}");
    }
}

/// The agent ends: its connection closes and the helper's hold is what is left.
/// Control: turn off as the asks end, and an update of the agent opens the computer.
#[tokio::test]
async fn an_agent_that_ends_leaves_the_block_to_the_helper() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    drop(r.asks);
    let ended = async { while r.status.changed().await.is_ok() {} };
    tokio::time::timeout(WAIT, ended).await.expect("it ends");
    assert!(r.machine.lock().in_force);
    assert!(r.calls.try_recv().is_err());
}
