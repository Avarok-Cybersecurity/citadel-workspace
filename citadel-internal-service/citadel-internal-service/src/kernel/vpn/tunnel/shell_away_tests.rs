//! The workspace server lost and back, through the shell: while away the helper blocks, and once
//! the session is back the tunnel asks the account's dialer for its server and opens on the new
//! connection by itself.

use super::fake_helper::*;
use super::fakes::*;
use super::rig::*;
use super::*;
use crate::kernel::vpn::tunnel::agent_ports::Reaching;
use crate::kernel::vpn::tunnel::ports::{Carried, NotTaken};
use citadel_internal_service_types::vpn::VpnRetryReason;
use futures::channel::mpsc::unbounded;
use futures::future::BoxFuture;

const AWAY: VpnState = VpnState::Reconnecting {
    attempt: 0,
    next_try_ms: 0,
    because: Some(VpnRetryReason::ServerAway),
};

#[tokio::test]
async fn the_block_holds_while_the_session_is_away_and_the_tunnel_returns_on_a_new_connection() {
    let (reach, mut reached) = unbounded();
    let current = Current::default();
    let ends = Reaching {
        ends: current.clone(),
        reach: Box::new(move |server| {
            let _ = reach.unbounded_send(server);
        }),
        no_path: Box::new(|_| false),
    };
    let mut r = rig_with(true, current, ends);
    let up = r.connected().await;
    r.ask(Ask::SessionAway);
    r.reaches(AWAY).await;
    r.until("blocking", |s| s.blocking == Some(true)).await;
    drop(up);
    assert!(reached.try_recv().is_err(), "nobody dialled while away");
    r.ask(Ask::SessionBack);
    assert_eq!(next(&mut reached).await, EXIT, "its dialer is asked");
    let _again = r.exit_grants().await;
    assert_eq!(next(&mut r.calls).await, Made::Hold);
    assert!(matches!(next(&mut r.calls).await, Made::Apply { .. }));
    assert!(r.machine.lock().in_force);
}

/// No time ends the block: the workspace comes back after a day, and the tunnel with it.
#[tokio::test(start_paused = true)]
async fn a_workspace_gone_for_a_day_is_blocked_all_along_and_the_tunnel_returns_with_it() {
    let mut r = rig(true);
    drop(r.connected().await);
    r.ask(Ask::SessionAway);
    r.reaches(AWAY).await;
    for hour in 0..24 {
        r.pass(3_600).await;
        let now = r.status.borrow().clone();
        assert_eq!((now.state, now.blocking), (AWAY, Some(true)), "{hour}");
    }
    assert_eq!(r.calls_so_far(), [Made::Hold]);
    assert!(r.machine.lock().in_force && r.told.lock().is_empty());
    let mut exit = r.current.connects();
    r.ask(Ask::SessionBack);
    r.grants(&mut exit).await;
    r.reaches(VpnState::Connected).await;
}

/// The exit returns after an hour, and the tunnel with it.
#[tokio::test(start_paused = true)]
async fn an_exit_gone_for_an_hour_is_blocked_all_along_and_found_again() {
    let mut r = rig(true);
    drop(r.connected().await);
    r.pass(120).await;
    r.reaches(VpnState::Blocked).await;
    r.pass(3_600).await;
    assert_eq!(r.status.borrow().state, VpnState::Blocked);
    assert_eq!(r.calls_so_far(), [Made::Hold]);
    let mut exit = r.current.connects();
    // Longer than the longest wait between two tries.
    r.pass(21).await;
    r.grants(&mut exit).await;
    r.reaches(VpnState::Connected).await;
}

/// Counts on a connection that ended on a path that may carry VPN, as that path still reads.
struct EndedOnAGoodPath;

impl Carried for EndedOnAGoodPath {
    fn carried(&mut self) -> BoxFuture<'_, ()> {
        Box::pin(std::future::ready(()))
    }
}

/// The server came back through the workspace's server alone: no ends, and no way found.
struct Parked(Current, u32);

impl CitadelEnds for Parked {
    type Source = Source;
    type Sink = MemSink;
    type Want = EndedOnAGoodPath;
    fn take(&mut self, server: u64) -> Result<(Source, MemSink), NotTaken> {
        self.1 += 1;
        assert!(self.1 < 50, "asked again and again with no wait");
        self.0.take(server).map_err(|_| NotTaken::NoPath)
    }
    fn want(_: &MemSink) -> EndedOnAGoodPath {
        EndedOnAGoodPath
    }
}

/// Control: keep the want of the connection that ended -> the tries follow with no wait.
#[tokio::test(start_paused = true)]
async fn a_server_back_with_no_way_that_carries_vpn_is_tried_at_the_usual_pace_until_there_is_one()
{
    let current = Current::default();
    let mut r = rig_with(true, current.clone(), Parked(current, 0));
    drop(r.connected().await);
    r.pass(120).await;
    assert_eq!(r.status.borrow().blocking, Some(true));
    let mut exit = r.current.connects();
    r.pass(21).await;
    r.grants(&mut exit).await;
    r.reaches(VpnState::Connected).await;
}

/// The person's first switch-on with the kill switch on, and the server never answers: at no
/// moment is it said to be blocked, the helper is asked for nothing, and it ends by saying why.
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
