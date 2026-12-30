//! The shell against in-memory ends: the test plays the exit and the device, and the helper is a
//! recorder (it would need root and change the machine's routes).

use super::fake_helper::*;
use super::fakes::*;
use super::rig::*;
use super::*;
use crate::kernel::vpn::tunnel::agent_ports::Vetted;
use crate::kernel::vpn::tunnel::ports::NotTaken;
use citadel_internal_service_types::vpn::VpnTurnOffWait;
use citadel_sdk::vpn::citadel_vpn::{Frame, Records};
use std::net::Ipv4Addr;
use std::sync::atomic::Ordering;

const OFF: VpnState = VpnState::Off;

#[tokio::test]
async fn the_helper_is_sent_the_ten_minute_hold_and_the_agents_carriers() {
    let mut r = rig(true);
    r.ask(Ask::TurnOn { server: EXIT });
    let _ends = r.exit_grants().await;
    let carriers = vec!["203.0.113.7".parse().unwrap()];
    let apply = Made::Apply { carriers };
    assert_eq!(next(&mut r.calls).await, apply);
    assert_eq!(r.status.borrow().server, Some(EXIT));
    assert_eq!(r.status.borrow().resolvers, grant().resolvers);
}

#[tokio::test]
async fn packets_cross_between_the_device_and_the_exit() {
    let mut r = rig(true);
    let (mut exit, mut device) = r.connected().await;
    device.send.unbounded_send(Ok(v4(ME, SITE))).unwrap();
    let out = Frame::Packet(v4(ME, SITE).0.freeze());
    assert_eq!(unframe(next(&mut exit.came).await), out);
    let back = frame(&Frame::Packet(v4(SITE, ME).0.freeze()));
    exit.send.unbounded_send(back).unwrap();
    assert_eq!(next(&mut device.came).await, v4(SITE, ME));
}

#[tokio::test]
async fn turning_off_has_the_helper_put_everything_back() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    r.ask(Ask::TurnOff);
    r.reaches(OFF).await;
    assert_eq!(next(&mut r.calls).await, Made::Stop);
    assert!(!r.machine.lock().in_force);
}

#[tokio::test]
async fn a_grant_that_arrives_after_turning_off_applies_nothing() {
    let mut r = rig(true);
    let mut exit = r.current.connects();
    r.ask(Ask::TurnOn { server: EXIT });
    next(&mut exit.came).await;
    r.ask(Ask::TurnOff);
    r.reaches(OFF).await;
    let _ = exit.send.unbounded_send(frame(&Frame::Grant(grant())));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(r.calls_so_far(), [], "nothing was applied");
}

/// 24 §24.1: after a pause the tunnel is back, or the block is.
#[tokio::test]
async fn a_pause_puts_everything_back_and_after_it_the_block_is_back() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    r.ask(Ask::Pause { seconds: 60 });
    r.reaches(VpnState::Paused { until_ms: 61_000 }).await;
    assert_eq!(next(&mut r.calls).await, Made::Stop);
    r.ask(Ask::Resume);
    r.until("blocking", |s| s.blocking == Some(true)).await;
    assert!(matches!(next(&mut r.calls).await, Made::Apply { .. }));
    assert!(matches!(next(&mut r.calls).await, Made::Hold));
    let _again = r.exit_grants().await;
}

#[tokio::test]
async fn an_overlap_waits_for_continue_before_the_helper_is_asked() {
    let mut r = rig(true);
    let mut exit = r.current.connects();
    r.ask(Ask::TurnOn { server: EXIT });
    next(&mut exit.came).await;
    let on_the_lan = Grant {
        v4: Some((Ipv4Addr::new(192, 168, 1, 50), 24)),
        ..grant()
    };
    let granted = frame(&Frame::Grant(on_the_lan));
    exit.send.unbounded_send(granted).unwrap();
    r.reaches(VpnState::AddressOverlap).await;
    assert_eq!(r.calls_so_far(), [], "nothing applied yet");
    r.ask(Ask::Continue);
    assert!(matches!(next(&mut r.calls).await, Made::Apply { .. }));
}

/// 19 §19.4: nobody agreed to records here, so no packet goes to a server that says it keeps them.
#[tokio::test]
async fn a_grant_that_keeps_more_than_was_agreed_to_is_never_used() {
    let mut r = rig(true);
    let mut exit = r.current.connects();
    r.ask(Ask::TurnOn { server: EXIT });
    next(&mut exit.came).await;
    let recording = Grant {
        records: Records::Connections { days: 1 },
        ..grant()
    };
    let granted = frame(&Frame::Grant(recording));
    exit.send.unbounded_send(granted).unwrap();
    r.reaches(VpnState::Stopped(VpnStopReason::KeepsMoreRecords))
        .await;
    assert_eq!(r.calls_so_far(), [], "nothing was applied");
}

/// 03 §3.4: a listed server whose entry does not hold is never asked, and the person is told why.
#[tokio::test]
async fn a_server_whose_entry_does_not_hold_is_not_used() {
    let current = Current::default();
    let _exit = current.connects();
    let ends = Vetted {
        ends: current.clone(),
        vet: Box::new(|_| Err(NotTaken::Unusable(VpnStopReason::ServerChanged))),
    };
    let mut r = rig_with(true, current, ends);
    r.ask(Ask::TurnOn { server: EXIT });
    r.reaches(VpnState::Stopped(VpnStopReason::ServerChanged))
        .await;
    assert_eq!(r.calls_so_far(), [], "the helper was asked");
}

/// The helper crashed, or was replaced, under a tunnel that carries.
#[tokio::test(start_paused = true)]
async fn a_helper_that_goes_away_is_noticed_and_the_tunnel_comes_back_over_its_block() {
    for block in [true, false] {
        let mut r = rig(block);
        let _ends = r.connected().await;
        {
            let mut machine = r.machine.lock();
            (machine.down, machine.gone) = (true, true);
        }
        r.until("not connected", |s| s.state != VpnState::Connected)
            .await;
        r.pass(3).await;
        let mut exit = r.current.connects();
        r.machine.lock().down = false;
        r.pass(10).await;
        // The new one keeps the rules from its journal: held, or put back first.
        let first = match block {
            true => Made::Hold,
            false => Made::Stop,
        };
        assert_eq!(r.calls_so_far().first(), Some(&first));
        r.grants(&mut exit).await;
        r.reaches(VpnState::Connected).await;
    }
}

#[tokio::test(start_paused = true)]
async fn turning_off_while_the_helper_is_down_says_so_and_is_delivered_once_it_is_back() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    r.machine.lock().down = true;
    r.ask(Ask::TurnOff);
    let because = Some(VpnTurnOffWait::HelperNotAnswering);
    r.reaches(VpnState::TurningOff { because }).await;
    r.pass(60).await;
    assert_ne!(r.status.borrow().state, OFF);
    r.machine.lock().down = false;
    r.pass(20).await;
    r.reaches(OFF).await;
    assert_eq!(r.calls_so_far(), [Made::Stop]);
    assert!(!r.machine.lock().in_force);
}

#[tokio::test]
async fn the_helpers_side_knows_when_the_vpn_was_last_turned_on() {
    let mut r = rig(true);
    let turned_on = |r: &Rig| r.machine.lock().turned_on.clone();
    let _first = r.connected().await;
    assert_eq!(turned_on(&r).len(), 1);
    r.ask(Ask::Change {
        server: EXIT,
        asked: asked(true),
    });
    let _changed = r.exit_grants().await;
    assert_eq!(turned_on(&r).len(), 1, "it was on");
    r.ask(Ask::TurnOff);
    r.reaches(OFF).await;
    r.clock.fetch_add(20_000, Ordering::Relaxed);
    r.ask(Ask::TurnOn { server: EXIT });
    let _second = r.exit_grants().await;
    let times = turned_on(&r);
    assert_eq!(times.len(), 2);
    assert_eq!(times[1], times[0] + 20_000);
}
