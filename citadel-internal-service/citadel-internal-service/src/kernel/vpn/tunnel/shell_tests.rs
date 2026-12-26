//! The shell against in-memory ends: the test plays the exit and the device, and the helper is a
//! recorder (it would need root and change the machine's routes).

use super::fakes::*;
use super::*;
use crate::kernel::vpn::tunnel::agent_ports::Vetted;
use crate::kernel::vpn::tunnel::ask::{Ask, TunnelStatus};
use crate::kernel::vpn::tunnel::core::TurnedOnBy;
use crate::kernel::vpn::tunnel::ports::NotTaken;
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, Frame, OnAgentGone, SendThrough};
use futures::channel::mpsc::{unbounded, UnboundedReceiver};
use futures::StreamExt;
use std::net::Ipv4Addr;
use std::time::Duration;

struct Rig {
    asks: mpsc::UnboundedSender<Ask>,
    status: watch::Receiver<TunnelStatus>,
    exit: Far,
    device: Far,
    calls: UnboundedReceiver<Call>,
}

fn rig() -> Rig {
    let (citadel, exit) = pair();
    let (os, device) = pair();
    let (calls_tx, calls) = unbounded();
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: true,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    let helper = Recorder {
        calls: calls_tx,
        device: Some(os),
    };
    let core = Tunnel::new(Want::Everything, choices, true, TurnedOnBy::Person);
    let (asks, status) = start(
        core,
        Want::Everything,
        helper,
        OneExit(Some(citadel)),
        Here::default(),
    );
    Rig {
        asks,
        status,
        exit,
        device,
        calls,
    }
}

async fn reaches(status: &mut watch::Receiver<TunnelStatus>, state: VpnState) {
    let reached = tokio::time::timeout(WAIT, status.wait_for(|s| s.state == state))
        .await
        .map(|running| running.map(|_| ()));
    if reached.is_err() {
        panic!("never {state:?}: {:?}", status.borrow());
    }
    reached.unwrap().expect("the shell is running");
}

async fn next<T>(rx: &mut UnboundedReceiver<T>) -> T {
    tokio::time::timeout(WAIT, rx.next())
        .await
        .expect("in time")
        .expect("open")
}

/// Turned on, asked, granted and applied.
async fn connected(r: &mut Rig) {
    r.asks.send(Ask::TurnOn { server: EXIT }).unwrap();
    assert_eq!(
        unframe(next(&mut r.exit.came).await),
        Frame::Ask(Want::Everything)
    );
    r.exit
        .send
        .unbounded_send(frame(&Frame::Grant(grant())))
        .unwrap();
    reaches(&mut r.status, VpnState::Connected).await;
}

#[tokio::test]
async fn the_helper_is_sent_the_ten_minute_hold_and_the_agents_carriers() {
    let mut r = rig();
    connected(&mut r).await;
    assert_eq!(
        next(&mut r.calls).await,
        Call::Apply {
            hold_limit_secs: 600,
            carriers: vec!["203.0.113.7".parse().unwrap()]
        }
    );
    assert_eq!(r.status.borrow().server, Some(EXIT));
    assert_eq!(r.status.borrow().resolvers, grant().resolvers);
}

#[tokio::test]
async fn packets_cross_between_the_device_and_the_exit() {
    let mut r = rig();
    connected(&mut r).await;
    r.device.send.unbounded_send(Ok(v4(ME, SITE))).unwrap();
    assert_eq!(
        unframe(next(&mut r.exit.came).await),
        Frame::Packet(v4(ME, SITE).0.freeze())
    );
    r.exit
        .send
        .unbounded_send(frame(&Frame::Packet(v4(SITE, ME).0.freeze())))
        .unwrap();
    assert_eq!(next(&mut r.device.came).await, v4(SITE, ME));
}

#[tokio::test]
async fn turning_off_has_the_helper_put_everything_back() {
    let mut r = rig();
    connected(&mut r).await;
    next(&mut r.calls).await;
    r.asks.send(Ask::TurnOff).unwrap();
    reaches(&mut r.status, VpnState::Off).await;
    assert_eq!(next(&mut r.calls).await, Call::Stop);
}

#[tokio::test]
async fn a_grant_that_arrives_after_turning_off_applies_nothing() {
    let mut r = rig();
    r.asks.send(Ask::TurnOn { server: EXIT }).unwrap();
    next(&mut r.exit.came).await;
    r.asks.send(Ask::TurnOff).unwrap();
    reaches(&mut r.status, VpnState::Off).await;
    assert_eq!(next(&mut r.calls).await, Call::Stop);
    let _ = r.exit.send.unbounded_send(frame(&Frame::Grant(grant())));
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(r.calls.try_recv().is_err(), "nothing was applied");
}

#[tokio::test]
async fn a_pause_puts_everything_back_and_resume_asks_again() {
    let mut r = rig();
    connected(&mut r).await;
    next(&mut r.calls).await;
    r.asks.send(Ask::Pause { seconds: 60 }).unwrap();
    reaches(&mut r.status, VpnState::Paused { until_ms: 61_000 }).await;
    assert_eq!(next(&mut r.calls).await, Call::Stop);
    // The rig's one connection was spent, so asking again finds none and waits to try again.
    r.asks.send(Ask::Resume).unwrap();
    let again = VpnState::Reconnecting {
        attempt: 1,
        next_try_ms: 1_000,
        because: None,
    };
    reaches(&mut r.status, again).await;
}

#[tokio::test]
async fn an_overlap_waits_for_continue_before_the_helper_is_asked() {
    let mut r = rig();
    r.asks.send(Ask::TurnOn { server: EXIT }).unwrap();
    next(&mut r.exit.came).await;
    let on_the_lan = Grant {
        v4: Some((Ipv4Addr::new(192, 168, 1, 50), 24)),
        ..grant()
    };
    r.exit
        .send
        .unbounded_send(frame(&Frame::Grant(on_the_lan)))
        .unwrap();
    reaches(&mut r.status, VpnState::AddressOverlap).await;
    assert!(r.calls.try_recv().is_err(), "nothing applied yet");
    r.asks.send(Ask::Continue).unwrap();
    assert!(matches!(next(&mut r.calls).await, Call::Apply { .. }));
}

/// 03 §3.4: a listed server whose entry does not hold is never asked, and the person is told why.
#[tokio::test]
async fn a_server_whose_entry_does_not_hold_is_not_used() {
    let (calls_tx, mut calls) = unbounded();
    let helper = Recorder {
        calls: calls_tx,
        device: None,
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: true,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    let core = Tunnel::new(Want::Everything, choices, true, TurnedOnBy::Person);
    let (citadel, _exit) = pair();
    let ends = Vetted {
        ends: OneExit(Some(citadel)),
        vet: Box::new(|_| Err(NotTaken::Unusable(VpnStopReason::ServerChanged))),
    };
    let (asks, mut status) = start(core, Want::Everything, helper, ends, Here::default());
    asks.send(Ask::TurnOn { server: EXIT }).unwrap();
    reaches(&mut status, VpnState::Stopped(VpnStopReason::ServerChanged)).await;
    assert!(
        !matches!(calls.try_recv(), Ok(Call::Apply { .. })),
        "the helper was asked"
    );
}
