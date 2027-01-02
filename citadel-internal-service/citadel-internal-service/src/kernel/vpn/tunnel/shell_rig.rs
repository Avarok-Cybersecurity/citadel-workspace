//! An account's tunnel over in-memory ends, and what a test holds of it.

use super::fake_helper::*;
use super::fakes::*;
use super::here::*;
use super::*;
use crate::kernel::vpn::my_records::MyRecords;
use crate::kernel::vpn::tunnel::core::TurnedOnBy;
use citadel_sdk::vpn::citadel_vpn::{Frame, Want};
use futures::channel::mpsc::{unbounded, UnboundedReceiver};
use futures::{FutureExt, StreamExt};
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) struct Rig {
    pub(super) asks: mpsc::UnboundedSender<Ask>,
    pub(super) status: watch::Receiver<TunnelStatus>,
    pub(super) current: Current,
    pub(super) calls: UnboundedReceiver<Made>,
    pub(super) devices: UnboundedReceiver<Far>,
    pub(super) machine: Arc<Mutex<Machine>>,
    pub(super) told: Told,
    pub(super) clock: Arc<AtomicU64>,
    pub(super) paths: FakePaths,
    pub(super) saves: Saves,
    pub(super) records: Arc<watch::Sender<MyRecords>>,
}

pub(super) fn rig(block_when_dropped: bool) -> Rig {
    let current = Current::default();
    rig_with(block_when_dropped, current.clone(), current)
}

pub(super) fn rig_with<E: CitadelEnds>(block: bool, current: Current, ends: E) -> Rig {
    rig_of(Tunnel::new(asked(block), TurnedOnBy::Person), current, ends)
}

pub(super) fn rig_of<E: CitadelEnds>(core: Tunnel, current: Current, ends: E) -> Rig {
    let (calls_tx, calls) = unbounded();
    let (devices_tx, devices) = unbounded();
    let machine = Arc::new(Mutex::new(Machine::default()));
    let helper = Recorder {
        calls: calls_tx,
        devices: devices_tx,
        machine: machine.clone(),
    };
    let here = Here::default();
    let (told, clock, paths) = (here.1.clone(), here.2.clone(), here.3.clone());
    let (saves, records) = (here.4.clone(), here.5.clone());
    let (asks, status) = start(core, helper, ends, here);
    Rig {
        asks,
        status,
        current,
        calls,
        devices,
        machine,
        told,
        clock,
        paths,
        saves,
        records,
    }
}

pub(super) async fn next<T>(rx: &mut UnboundedReceiver<T>) -> T {
    let next = tokio::time::timeout(WAIT, rx.next()).await;
    next.expect("in time").expect("open")
}

impl Rig {
    pub(super) fn ask(&self, ask: Ask) {
        self.asks.send(ask).unwrap();
    }

    pub(super) async fn until(&mut self, what: &str, holds: impl FnMut(&TunnelStatus) -> bool) {
        let reached = tokio::time::timeout(WAIT, self.status.wait_for(holds)).await;
        let reached = reached.map(|running| running.map(|_| ()));
        match reached {
            Ok(running) => running.expect("the shell is running"),
            Err(_) => panic!("never {what}: {:?}", self.status.borrow()),
        }
    }

    pub(super) async fn reaches(&mut self, state: VpnState) {
        self.until(&format!("{state:?}"), |s| s.state == state)
            .await;
    }

    /// The exit on a new connection of the session's, asked and granting: the tunnel is up.
    pub(super) async fn exit_grants(&mut self) -> (Far, Far) {
        let mut exit = self.current.connects();
        self.grants(&mut exit).await;
        self.reaches(VpnState::Connected).await;
        let device = next(&mut self.devices).await;
        (exit, device)
    }

    pub(super) async fn grants(&mut self, exit: &mut Far) {
        let asked = unframe(next(&mut exit.came).await);
        assert!(matches!(asked, Frame::Ask(ask) if ask.want == Want::Everything));
        let granted = frame(&Frame::Grant(grant()));
        exit.send.unbounded_send(granted).unwrap();
    }

    /// Turned on and up; the helper's first call is taken.
    pub(super) async fn connected(&mut self) -> (Far, Far) {
        self.ask(Ask::TurnOn { server: EXIT });
        let ends = self.exit_grants().await;
        assert!(matches!(next(&mut self.calls).await, Made::Apply { .. }));
        ends
    }

    /// The calls made and not yet taken.
    pub(super) fn calls_so_far(&mut self) -> Vec<Made> {
        let mut calls = Vec::new();
        while let Some(Some(call)) = self.calls.next().now_or_never() {
            calls.push(call);
        }
        calls
    }

    /// The machine's clock and the runtime's go on together, a second at a time.
    pub(super) async fn pass(&self, seconds: u64) {
        for _ in 0..seconds {
            self.clock.fetch_add(1_000, Ordering::Relaxed);
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }
}
