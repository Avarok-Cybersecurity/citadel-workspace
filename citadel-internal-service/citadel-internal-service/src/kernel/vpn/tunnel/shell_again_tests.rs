//! The VPN turned off and on over one connection that stays up: each tunnel waits for the one
//! before it to put everything back, reads nothing that came for it, and leaves nothing behind.

use super::fakes::*;
use super::*;
use crate::kernel::vpn::tap_udp::{LentSource, TappedSource};
use crate::kernel::vpn::tunnel::core::TurnedOnBy;
use crate::kernel::vpn::tunnel::ports::NotTaken;
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, Frame, OnAgentGone, Plan, SendThrough};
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
    fn apply(&mut self, _: &Plan, _: Vec<IpAddr>, _: u32) -> Result<Device, String> {
        if self.left.rules.fetch_add(1, Ordering::SeqCst) > 0 {
            return Err("the last tunnel's rules are still in force".into());
        }
        self.left.devices.fetch_add(1, Ordering::SeqCst);
        let ((source, sink), far) = pair();
        let _ = self.applied.send(far);
        Ok(Device {
            source: Box::new(source),
            sink: Box::new(sink),
            held: Box::new(OpenDevice(self.left.devices.clone())),
        })
    }
    fn stop(&mut self) -> Result<(), String> {
        std::thread::sleep(Duration::from_millis(20));
        self.left.rules.store(0, Ordering::SeqCst);
        Ok(())
    }
}

/// Controls: drop the wait for the turn in `Shell::run` and a tunnel meets the last one's rules;
/// drop the awaits at its end and rules outlive the turn.
#[tokio::test(flavor = "multi_thread")]
async fn turned_off_and_on_many_times_each_tunnel_is_whole_and_leaves_nothing() {
    let ((source, sink), exit) = pair();
    let ends = Lasting(TappedSource::new(source), sink);
    let (to_member, mut asked) = (exit.send, exit.came);
    let answers = to_member.clone();
    let _exit = tokio::spawn(async move {
        while let Some(packet) = asked.next().await {
            if let Frame::Ask(_) = unframe(packet) {
                let _ = answers.unbounded_send(frame(&Frame::Grant(grant())));
            }
        }
    });
    let (here, left) = (Here::default(), Left::default());
    let tasks = || {
        tokio::runtime::Handle::current()
            .metrics()
            .num_alive_tasks()
    };
    let before = tasks();
    for round in 0..50u8 {
        let (applied, mut devices) = mpsc::unbounded_channel();
        let helper = SlowHelper {
            left: left.clone(),
            applied,
        };
        let choices = ClientChoices {
            send_through: SendThrough::All,
            local_network: true,
            on_agent_gone: OnAgentGone::Hold,
            accept_overlap: false,
        };
        let core = Tunnel::new(Want::Everything, choices, true, TurnedOnBy::Person);
        let (asks, mut status) = start(core, Want::Everything, helper, ends.clone(), here.clone());
        asks.send(Ask::TurnOn { server: EXIT }).unwrap();
        let up = status.wait_for(|s| s.state == VpnState::Connected);
        let up = tokio::time::timeout(WAIT, up).await.map(|s| s.is_ok());
        assert_eq!(up, Ok(true), "round {round}: {:?}", status.borrow().state);
        let mut device = devices.recv().await.expect("applied");
        let mine = v4([93, 184, 216, round], ME);
        to_member
            .unbounded_send(frame(&Frame::Packet(mine.0.clone().freeze())))
            .unwrap();
        let first = tokio::time::timeout(WAIT, device.came.next()).await;
        assert_eq!(first, Ok(Some(mine.clone())), "round {round}: not its own");
        drop(asks);
        // Too late for this tunnel, and not the next one's.
        for _ in 0..20 {
            let late = frame(&Frame::Packet(mine.0.clone().freeze()));
            to_member.unbounded_send(late).unwrap();
        }
    }
    let _over = here.3.lock().await;
    assert_eq!(left.rules.load(Ordering::SeqCst), 0, "rules in force");
    assert_eq!(left.devices.load(Ordering::SeqCst), 0, "a device open");
    assert!(ends.0.lend().is_ok(), "its datagrams still held");
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(tasks(), before, "a task left running");
}
