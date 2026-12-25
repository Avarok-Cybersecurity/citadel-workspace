//! The workspace server lost and back, through the shell: while away the kill switch's block
//! stays applied (no stop reaches the helper), and once the session is back the tunnel asks the
//! account's dialer for its server and opens on the new connection by itself.

use super::fakes::*;
use super::*;
use crate::kernel::vpn::tunnel::agent_ports::Reaching;
use crate::kernel::vpn::tunnel::ask::{Ask, TunnelStatus};
use crate::kernel::vpn::tunnel::ports::NotTaken;
use citadel_internal_service_types::vpn::VpnRetryReason;
use citadel_sdk::vpn::citadel_vpn::{ClientChoices, Frame, OnAgentGone, Plan, SendThrough};
use futures::channel::mpsc::{unbounded, UnboundedReceiver, UnboundedSender};
use futures::StreamExt;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};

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

#[tokio::test]
async fn the_block_holds_while_the_session_is_away_and_the_tunnel_returns_on_a_new_connection() {
    let current = Current::default();
    let (citadel, mut exit) = pair();
    *current.0.lock().unwrap() = Some(citadel);
    let (calls_tx, mut calls) = unbounded();
    let ((first, _first_far), (second, _second_far)) = (pair(), pair());
    let devices = vec![second, first];
    let (reach_tx, mut reached) = unbounded();
    let ends = Reaching {
        ends: current.clone(),
        reach: Box::new(move |server| {
            let _ = reach_tx.unbounded_send(server);
        }),
    };
    let helper = Devices {
        calls: calls_tx,
        devices,
    };
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: true,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    };
    let core = Tunnel::new(Want::Everything, choices, true);
    let (asks, mut status) = start(core, Want::Everything, helper, ends, Here);

    asks.send(Ask::TurnOn { server: EXIT }).unwrap();
    granted(&mut exit).await;
    reaches(&mut status, VpnState::Connected).await;
    assert_eq!(next(&mut calls).await, "apply");

    asks.send(Ask::SessionAway).unwrap();
    let away = VpnState::Reconnecting {
        attempt: 0,
        next_try_ms: 0,
        because: Some(VpnRetryReason::ServerAway),
    };
    reaches(&mut status, away).await;
    drop(exit);
    asks.send(Ask::SessionBack).unwrap();
    assert_eq!(
        next(&mut reached).await,
        EXIT,
        "the dialer is asked for the exit"
    );
    let (citadel, mut exit) = pair();
    *current.0.lock().unwrap() = Some(citadel);
    granted(&mut exit).await;
    reaches(&mut status, VpnState::Connected).await;
    assert_eq!(
        next(&mut calls).await,
        "apply",
        "nothing was put back in the gap"
    );
}
