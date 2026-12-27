//! The VPN turned off and on over one connection that stays up: each time the machine is put back
//! first, nothing that came for the last tunnel is read, and nothing is left behind.

use super::fakes::*;
use super::here::Here;
use super::*;
use crate::kernel::vpn::tap_udp::{LentSource, TappedSource};
use crate::kernel::vpn::tunnel::core::TurnedOnBy;
use crate::kernel::vpn::tunnel::ports::{News, NotTaken};
use citadel_sdk::vpn::citadel_vpn::{Frame, Plan};
use citadel_vpn_helper_client::wire::Workspace;
use futures::StreamExt;
use std::net::IpAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

/// The one connection to the exit, its datagrams lent to each tunnel in turn.
#[derive(Clone)]
struct Lasting(TappedSource<Source>, MemSink);

impl CitadelEnds for Lasting {
    type Source = LentSource<Source>;
    type Sink = MemSink;
    type Want = NeverCarried;
    fn take(&mut self, _: u64) -> Result<(Self::Source, MemSink), NotTaken> {
        Ok((self.0.lend_emptied()?, self.1.clone()))
    }
    fn want(_: &MemSink) -> NeverCarried {
        NeverCarried
    }
}

/// What is left on the machine: rules in force and devices open.
#[derive(Clone, Default)]
struct Left {
    rules: Arc<AtomicUsize>,
    devices: Arc<AtomicUsize>,
}

struct OpenDevice(Arc<AtomicUsize>);

impl Drop for OpenDevice {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

/// The machine's helper: slow to put things back, and one tunnel at a time.
struct SlowHelper {
    left: Left,
    applied: mpsc::UnboundedSender<Far>,
}

impl Helper for SlowHelper {
    fn apply(&mut self, _: &Plan, _: Vec<IpAddr>, _: u32) -> Result<Device, HelperFailure> {
        self.left.rules.store(1, Ordering::SeqCst);
        self.left.devices.fetch_add(1, Ordering::SeqCst);
        let ((source, sink), far) = pair();
        let _ = self.applied.send(far);
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(OpenDevice(self.left.devices.clone())),
        })
    }
    fn hold(&mut self, _: Workspace) -> Result<InPlace, HelperFailure> {
        Ok(match self.left.rules.load(Ordering::SeqCst) {
            0 => InPlace::Nothing,
            _ => InPlace::Rules { left: None },
        })
    }
    fn alive(&mut self, workspace: Workspace) -> Result<InPlace, HelperFailure> {
        self.hold(workspace)
    }
    fn stop(&mut self) -> Result<(), HelperFailure> {
        std::thread::sleep(Duration::from_millis(20));
        self.left.rules.store(0, Ordering::SeqCst);
        Ok(())
    }
    fn turned_on(&mut self, _: u64) {}
    fn end_heard(&mut self) -> Result<(), HelperFailure> {
        Ok(())
    }
    fn news(&mut self) -> Option<News> {
        None
    }
}

/// Controls: make the helper's calls without waiting for the one before, and a stop undoes the
/// tunnel after it; lend the datagrams unemptied, and a tunnel reads the last one's.
#[tokio::test(flavor = "multi_thread")]
async fn turned_off_and_on_many_times_each_tunnel_is_whole_and_leaves_nothing() {
    let ((source, sink), exit) = pair();
    let ends = Lasting(TappedSource::new(source), sink);
    let (to_member, mut asked_of_it) = (exit.send, exit.came);
    let answers = to_member.clone();
    let _exit = tokio::spawn(async move {
        while let Some(packet) = asked_of_it.next().await {
            if let Frame::Ask(_) = unframe(packet) {
                let _ = answers.unbounded_send(frame(&Frame::Grant(grant())));
            }
        }
    });
    let left = Left::default();
    let (applied, mut devices) = mpsc::unbounded_channel();
    let helper = SlowHelper {
        left: left.clone(),
        applied,
    };
    let core = Tunnel::new(asked(true), TurnedOnBy::Person);
    let (asks, mut status) = start(core, helper, ends.clone(), Here::default());
    let mut reaches = async |state: VpnState| {
        let reached = tokio::time::timeout(WAIT, status.wait_for(|s| s.state == state)).await;
        assert!(matches!(reached, Ok(Ok(_))), "never {state:?}");
    };
    for round in 0..50u8 {
        asks.send(Ask::TurnOn { server: EXIT }).unwrap();
        reaches(VpnState::Connected).await;
        let mut device = devices.recv().await.expect("applied");
        assert_eq!(left.rules.load(Ordering::SeqCst), 1, "round {round}");
        let mine = v4([93, 184, 216, round], ME);
        let packet = || frame(&Frame::Packet(mine.0.clone().freeze()));
        to_member.unbounded_send(packet()).unwrap();
        let first = tokio::time::timeout(WAIT, device.came.next()).await;
        assert_eq!(first, Ok(Some(mine.clone())), "round {round}: not its own");
        asks.send(Ask::TurnOff).unwrap();
        // Half the rounds turn it on again before the helper is done.
        if round % 2 == 0 {
            reaches(VpnState::Off).await;
            assert_eq!(left.rules.load(Ordering::SeqCst), 0, "round {round}");
        }
        // Too late for this tunnel, and not the next one's.
        for _ in 0..20 {
            to_member.unbounded_send(packet()).unwrap();
        }
    }
    reaches(VpnState::Off).await;
    let closed = async {
        while left.devices.load(Ordering::SeqCst) > 0 || ends.0.lend().is_err() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    let closed = tokio::time::timeout(WAIT, closed).await;
    assert_eq!(closed, Ok(()), "a device open, or its datagrams still held");
}
