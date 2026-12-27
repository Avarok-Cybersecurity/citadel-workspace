//! The agent's word to the helper that it is there: said by the loop that runs the tunnel, so one
//! that hangs goes silent, and what the helper says by itself is never answered with a block.

use super::fake_helper::*;
use super::fakes::*;
use super::rig::*;
use super::*;
use crate::kernel::vpn::store::Known;
use crate::kernel::vpn::tunnel::core::Because;
use crate::kernel::vpn::tunnel::core::TurnedOnBy;
use crate::kernel::vpn::tunnel::ports::News;
use citadel_vpn_helper_client::wire::{Workspace, ALIVE_EVERY_SECS, SILENT_AFTER_SECS};
use futures::{FutureExt, StreamExt};

fn words(r: &Rig) -> usize {
    r.machine.lock().heard.len()
}

/// Control: say it only with a tunnel up, and a block is taken for one whose agent hangs.
#[tokio::test(start_paused = true)]
async fn it_is_said_with_a_tunnel_up_and_with_a_block_and_not_once_it_is_off() {
    let mut r = rig(true);
    let ends = r.connected().await;
    let minute = 60 / u64::from(ALIVE_EVERY_SECS);
    r.pass(60).await;
    let up = words(&r);
    assert!(up as u64 + 1 >= minute, "{up} words in a minute");
    drop(ends);
    r.until("blocking", |s| s.blocking == Some(true)).await;
    let before = words(&r);
    r.pass(60).await;
    assert!((words(&r) - before) as u64 + 1 >= minute, "over a block");
    r.ask(Ask::TurnOff);
    r.reaches(VpnState::Off).await;
    let off = words(&r);
    r.pass(60).await;
    assert_eq!(words(&r), off, "nothing of it is in force");
}

/// Control: always say that the workspace is there, and its absence never ends the block.
#[tokio::test(start_paused = true)]
async fn the_word_says_how_long_the_workspace_has_been_away() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    r.pass(10).await;
    assert_eq!(r.machine.lock().heard.last(), Some(&Workspace::There));
    r.ask(Ask::SessionAway);
    r.pass(60).await;
    let last = r.machine.lock().heard.last().copied();
    let Some(Workspace::Away { for_secs }) = last else {
        panic!("away for a minute, and it said {last:?}");
    };
    assert!((50..=61).contains(&for_secs), "{for_secs}");
    r.ask(Ask::SessionBack);
    r.pass(10).await;
    assert_eq!(r.machine.lock().heard.last(), Some(&Workspace::There));
}

/// The loop stands still in the test's hands, everything else of the agent running.
/// Control: say it from a task of its own, and the words go on.
#[tokio::test(flavor = "multi_thread")]
async fn a_loop_that_hangs_goes_silent_and_speaks_again_once_it_runs() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    let heard = |r: &Rig, more: usize| {
        let machine = r.machine.clone();
        let wait = async move {
            while machine.lock().heard.len() < more {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(2 * u64::from(ALIVE_EVERY_SECS)), wait)
    };
    heard(&r, 1).await.expect("it runs");
    let hanging = r.told.clone();
    let (stands, stood) = std::sync::mpsc::channel::<()>();
    let (taken, took) = std::sync::mpsc::channel::<()>();
    let hold = std::thread::spawn(move || {
        let _held = hanging.lock();
        taken.send(()).unwrap();
        let _ = stood.recv();
    });
    took.recv().unwrap();
    // The helper ends the block, and telling the person of it is where the loop stands still.
    r.machine.lock().said = Some(News::Ended(1, Because::AgentSilent));
    // The runtime's own clock may stand still with the loop.
    std::thread::sleep(Duration::from_secs(2));
    let before = words(&r);
    let silence = Duration::from_secs(u64::from(ALIVE_EVERY_SECS) + 2);
    std::thread::sleep(silence);
    assert_eq!(words(&r), before, "a word of a loop that does not run");
    stands.send(()).unwrap();
    hold.join().unwrap();
    r.ask(Ask::TurnOn { server: EXIT });
    let _again = r.exit_grants().await;
    heard(&r, before + 1).await.expect("it runs again");
}

/// Turned off by the person outside this agent, or ended by the helper's clock.
/// Control: take either for a lost connection, and the block is back.
#[tokio::test(start_paused = true)]
async fn what_the_helper_ended_is_never_blocked_again() {
    let ended = VpnState::Stopped(VpnStopReason::AgentSilent);
    for (news, state) in [
        (News::TurnedOff(1), VpnState::Off),
        (News::Ended(1, Because::AgentSilent), ended),
    ] {
        let mut r = rig(true);
        drop(r.connected().await);
        r.until("blocking", |s| s.blocking == Some(true)).await;
        // The hold that began the block is made on a thread of its own.
        r.pass(1).await;
        r.calls_so_far();
        {
            let mut machine = r.machine.lock();
            (machine.in_force, machine.said) = (false, Some(news));
        }
        r.reaches(state).await;
        // It closed the connection behind its word.
        r.machine.lock().gone = true;
        r.pass(120).await;
        let calls = r.calls_so_far();
        let blocks = |call: &Made| !matches!(call, Made::Stop);
        assert!(!calls.iter().any(blocks), "{news:?}: {calls:?}");
        assert_eq!(r.status.borrow().state, state);
        assert_eq!(r.status.borrow().blocking, Some(false));
    }
}

/// An agent that was stopped and runs again finds everything that waited for it at once.
/// Control: take what woke the loop first, and the helper is asked to block again.
#[tokio::test(start_paused = true)]
async fn an_agent_that_wakes_hears_what_the_helper_did_before_it_does_anything() {
    let mut r = rig(true);
    drop(r.connected().await);
    r.until("blocking", |s| s.blocking == Some(true)).await;
    r.pass(1).await;
    r.calls_so_far();
    {
        let mut machine = r.machine.lock();
        (machine.in_force, machine.said) = (false, Some(News::Ended(1, Because::AgentSilent)));
    }
    r.ask(Ask::SessionAway);
    r.reaches(VpnState::Stopped(VpnStopReason::AgentSilent))
        .await;
    r.pass(10).await;
    assert_eq!(r.calls_so_far(), []);
    assert_eq!(*r.told.lock(), [VpnStopReason::AgentSilent], "told once");
}

/// The person turned the VPN off while the agent hung in its tries. It wakes with everything that
/// came meanwhile at once: a try that is due, a session that left and is back, and an exit that
/// would grant. For a person's tunnel and a start-up file's alike.
/// Control: act on what woke the loop and drop the turn-off, and the tunnel is asked for again.
#[tokio::test(start_paused = true)]
async fn an_agent_that_wakes_after_a_turn_off_by_hand_asks_for_nothing_until_a_person_does() {
    for by in [TurnedOnBy::Person, TurnedOnBy::StartUpFile] {
        let current = Current::default();
        let mut r = rig_of(Tunnel::new(asked(true), by), current.clone(), current);
        drop(r.connected().await);
        r.until("blocking", |s| s.blocking == Some(true)).await;
        r.pass(1).await;
        r.calls_so_far();
        {
            let mut machine = r.machine.lock();
            (machine.in_force, machine.said) = (false, Some(News::TurnedOff(1)));
        }
        let mut exit = r.current.connects();
        r.ask(Ask::SessionAway);
        r.ask(Ask::SessionBack);
        r.reaches(VpnState::Off).await;
        r.machine.lock().gone = true;
        r.pass(120).await;
        r.ask(Ask::SessionAway);
        r.ask(Ask::SessionBack);
        r.pass(120).await;
        let calls = r.calls_so_far();
        let asks = |call: &Made| !matches!(call, Made::Stop);
        assert!(!calls.iter().any(asks), "{by:?}: {calls:?}");
        assert!(exit.came.next().now_or_never().is_none(), "{by:?}: opened");
        assert_eq!(r.status.borrow().state, VpnState::Off);
        r.ask(Ask::TurnOn { server: EXIT });
        r.grants(&mut exit).await;
        r.reaches(VpnState::Connected).await;
    }
}

/// Control: say that it is known before it is saved, and an agent that ends in between has the VPN
/// on again at its next start.
#[tokio::test(start_paused = true)]
async fn a_turn_off_from_outside_is_known_here_only_once_it_is_saved() {
    for (fails, heard) in [(false, 1), (true, 0)] {
        let mut r = rig(true);
        let _ends = r.connected().await;
        r.saves.0.lock().1 = fails;
        r.machine.lock().said = Some(News::TurnedOff(1));
        r.reaches(VpnState::Off).await;
        r.pass(5).await;
        let end = Known {
            tunnel: 1,
            turned_off: true,
        };
        assert_eq!(r.saves.0.lock().0, [end], "saved once");
        assert_eq!(r.machine.lock().ends_heard, heard, "saving fails: {fails}");
        assert!(r.told.lock().is_empty(), "the person did it");
    }
}

/// The helper gives an agent up only after several words did not come.
const _: () = assert!(SILENT_AFTER_SECS >= 3 * ALIVE_EVERY_SECS);
