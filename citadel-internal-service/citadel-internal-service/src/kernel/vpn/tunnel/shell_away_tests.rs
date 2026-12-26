//! The workspace server lost and back, through the shell: while away the kill switch's block
//! stays applied (no stop reaches the helper), and once the session is back the tunnel asks the
//! account's dialer for its server and opens on the new connection by itself.

use super::fakes::*;
use super::*;
use crate::kernel::vpn::tunnel::agent_ports::Reaching;
use crate::kernel::vpn::tunnel::ask::{Ask, TunnelStatus};
use crate::kernel::vpn::tunnel::core::{TurnedOnBy, LOOK_EVERY_MS};
use crate::kernel::vpn::tunnel::ports::NotTaken;
use citadel_internal_service_types::vpn::VpnRetryReason;
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, Frame, OnAgentGone, Plan, SendThrough};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::{FutureExt, StreamExt};
use std::net::IpAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

type Pair = (Source, MemSink);

/// The connection to the exit the session holds now, if any: the test makes a new one.
#[derive(Clone, Default)]
struct Current(Arc<Mutex<Option<Pair>>>);

impl CitadelEnds for Current {
    type Source = Source;
    type Sink = MemSink;
    type Want = NeverCarried;
    fn take(&mut self, server: u64) -> Result<Pair, NotTaken> {
        assert_eq!(server, EXIT);
        self.0.lock().unwrap().take().ok_or(NotTaken::NotYet)
    }
    fn want(_: &MemSink) -> NeverCarried {
        NeverCarried
    }
}

/// A device for every plan applied, each call recorded.
struct Devices {
    calls: UnboundedSender<&'static str>,
    devices: Vec<Pair>,
}

impl Helper for Devices {
    fn apply(&mut self, _: &Plan, _: Vec<IpAddr>, _: u32) -> Result<Device, String> {
        let _ = self.calls.unbounded_send("apply");
        let (source, sink) = self.devices.pop().ok_or("no device left")?;
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(()),
        })
    }
    fn stop(&mut self) -> Result<(), String> {
        let _ = self.calls.unbounded_send("stop");
        Ok(())
    }
}

async fn next<T>(rx: &mut UnboundedReceiver<T>) -> T {
    tokio::time::timeout(WAIT, rx.next())
        .await
        .expect("in time")
        .expect("open")
}

async fn reaches(status: &mut watch::Receiver<TunnelStatus>, state: VpnState) {
    let reached = tokio::time::timeout(WAIT, status.wait_for(|s| s.state == state))
        .await
        .map(|running| running.map(|_| ()));
    if reached.is_err() {
        panic!("never {state:?}: {:?}", status.borrow());
    }
}

async fn granted(exit: &mut Far) {
    assert_eq!(
        unframe(next(&mut exit.came).await),
        Frame::Ask(Want::Everything)
    );
    exit.send
        .unbounded_send(frame(&Frame::Grant(grant())))
        .unwrap();
}

/// A tunnel that is up with the kill switch on, and everything around it the test holds.
struct Up {
    asks: mpsc::UnboundedSender<Ask>,
    status: watch::Receiver<TunnelStatus>,
    current: Current,
    calls: UnboundedReceiver<&'static str>,
    reached: UnboundedReceiver<u64>,
    exit: Far,
    told: Told,
    clock: Arc<AtomicU64>,
    _devices: [Far; 2],
}

async fn up() -> Up {
    let current = Current::default();
    let (citadel, mut exit) = pair();
    *current.0.lock().unwrap() = Some(citadel);
    let (calls_tx, mut calls) = unbounded();
    let ((first, first_far), (second, second_far)) = (pair(), pair());
    let (reach_tx, reached) = unbounded();
    let ends = Reaching {
        ends: current.clone(),
        reach: Box::new(move |server| {
            let _ = reach_tx.unbounded_send(server);
        }),
    };
    let helper = Devices {
        calls: calls_tx,
        devices: vec![second, first],
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: true,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    let core = Tunnel::new(Want::Everything, choices, true, TurnedOnBy::Person);
    let here = Here::default();
    let (told, clock) = (here.1.clone(), here.2.clone());
    let (asks, mut status) = start(core, Want::Everything, helper, ends, here);
    asks.send(Ask::TurnOn { server: EXIT }).unwrap();
    granted(&mut exit).await;
    reaches(&mut status, VpnState::Connected).await;
    assert_eq!(next(&mut calls).await, "apply");
    Up {
        asks,
        status,
        current,
        calls,
        reached,
        exit,
        told,
        clock,
        _devices: [first_far, second_far],
    }
}

const AWAY: VpnState = VpnState::Reconnecting {
    attempt: 0,
    next_try_ms: 0,
    because: Some(VpnRetryReason::ServerAway),
};

#[tokio::test]
async fn the_block_holds_while_the_session_is_away_and_the_tunnel_returns_on_a_new_connection() {
    let mut up = up().await;
    up.asks.send(Ask::SessionAway).unwrap();
    reaches(&mut up.status, AWAY).await;
    drop(up.exit);
    up.asks.send(Ask::SessionBack).unwrap();
    assert_eq!(
        next(&mut up.reached).await,
        EXIT,
        "the dialer is asked for the exit"
    );
    let (citadel, mut exit) = pair();
    *up.current.0.lock().unwrap() = Some(citadel);
    granted(&mut exit).await;
    reaches(&mut up.status, VpnState::Connected).await;
    assert_eq!(
        next(&mut up.calls).await,
        "apply",
        "nothing was put back in the gap"
    );
}

/// The server still holds the dropped session, so the agent keeps trying: the block ends anyway.
/// Control: leave `recovering` unset in `Tunnel::away` and the helper is never told to stop.
#[tokio::test]
async fn the_block_ends_at_ten_minutes_while_the_agent_is_still_trying() {
    let mut up = up().await;
    up.asks.send(Ask::SessionAway).unwrap();
    reaches(&mut up.status, AWAY).await;
    tokio::time::pause();
    tokio::time::sleep(Duration::from_millis(599_000)).await;
    assert_eq!(up.status.borrow().state, AWAY, "just under");
    assert!(
        up.calls.next().now_or_never().is_none(),
        "nothing put back yet"
    );
    assert!(up.told.lock().is_empty());
    tokio::time::sleep(Duration::from_millis(2_000)).await;
    let too_long = VpnState::Stopped(VpnStopReason::WorkspaceAway);
    reaches(&mut up.status, too_long).await;
    assert_eq!(next(&mut up.calls).await, "stop");
    assert_eq!(*up.told.lock(), [VpnStopReason::WorkspaceAway]);
}

/// Control: do not feed `StoppedCarrying` and the block ends 62 seconds late.
#[tokio::test]
async fn a_link_that_died_before_the_session_starts_the_ten_minutes() {
    let mut up = up().await;
    drop(up.exit);
    let retrying = up
        .status
        .wait_for(|s| matches!(s.state, VpnState::Reconnecting { attempt: 1, .. }));
    let _lost = tokio::time::timeout(WAIT, retrying)
        .await
        .expect("in time")
        .expect("running")
        .state;
    up.clock.store(62_000, Ordering::Relaxed);
    up.asks.send(Ask::SessionAway).unwrap();
    reaches(&mut up.status, AWAY).await;
    tokio::time::pause();
    tokio::time::sleep(Duration::from_millis(537_000)).await;
    assert_eq!(up.status.borrow().state, AWAY, "just under");
    tokio::time::sleep(Duration::from_millis(2_000)).await;
    reaches(
        &mut up.status,
        VpnState::Stopped(VpnStopReason::WorkspaceAway),
    )
    .await;
}

/// Control: set no timer on `Hold` and the tunnel stays blocked though its exit is back.
#[tokio::test]
async fn a_blocked_tunnel_finds_its_exit_again_by_itself() {
    let mut up = up().await;
    tokio::time::pause();
    drop(up.exit);
    tokio::time::sleep(Duration::from_secs(120)).await;
    reaches(&mut up.status, VpnState::Blocked).await;
    let (citadel, mut exit) = pair();
    *up.current.0.lock().unwrap() = Some(citadel);
    tokio::time::sleep(Duration::from_millis(LOOK_EVERY_MS.into())).await;
    granted(&mut exit).await;
    reaches(&mut up.status, VpnState::Connected).await;
    assert_eq!(next(&mut up.calls).await, "apply", "never put back");
}
