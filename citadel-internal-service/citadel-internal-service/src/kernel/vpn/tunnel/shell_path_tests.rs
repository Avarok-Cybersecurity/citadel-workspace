//! The page told of the running tunnel's path, each time it moves.

use super::fakes::*;
use super::rig::*;
use super::*;
use crate::kernel::vpn::tunnel::paths::Route;
use citadel_internal_service_types::vpn::{VpnCarrier, VpnLive};

/// The connection is making a path: no other wait says so.
const NO_PATH: VpnState = VpnState::Reconnecting {
    attempt: 1,
    next_try_ms: 0,
    because: None,
};

fn relay() -> VpnCarrier {
    let name = Some("Avarok relay 1".to_string());
    VpnCarrier::Relay { name }
}

impl Rig {
    fn moves_to(&self, carrier: Option<VpnCarrier>) {
        let route = carrier.map(|carrier| Route {
            carrier,
            rtt_ms: Some(20),
        });
        self.paths.0.send_replace(route);
    }

    fn live(&self) -> Option<VpnLive> {
        self.status.borrow().live.clone()
    }

    async fn told_of(&mut self, carrier: VpnCarrier) {
        let on = |s: &TunnelStatus| s.live.as_ref().and_then(|live| live.carrier.clone());
        let what = format!("told of {carrier:?}");
        self.until(&what, |s| on(s) == Some(carrier.clone())).await;
        assert_eq!(self.status.borrow().state, VpnState::Connected);
    }
}

/// Controls: read the path once, as the tunnel opens, and the page goes on saying `Direct`; wait
/// for the look each second, and the move is told late.
#[tokio::test(start_paused = true)]
async fn direct_then_a_relay_then_direct_again_is_told_each_time_at_once() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    r.told_of(VpnCarrier::Direct).await;
    for carrier in [relay(), VpnCarrier::Direct] {
        let moved = tokio::time::Instant::now();
        r.moves_to(Some(carrier.clone()));
        r.told_of(carrier).await;
        assert!(moved.elapsed() < Duration::from_millis(100));
    }
    assert_eq!(r.calls_so_far(), [], "the helper has nothing to do with it");
}

/// Control: leave the path out of the state, and a tunnel that carries nothing says `Connected`.
#[tokio::test(start_paused = true)]
async fn a_tunnel_waiting_for_a_path_is_not_connected_and_goes_on_by_itself_once_there_is_one() {
    let mut r = rig(true);
    let (mut exit, device) = r.connected().await;
    r.moves_to(None);
    r.reaches(NO_PATH).await;
    assert_eq!(r.live(), None);
    r.moves_to(Some(relay()));
    r.told_of(relay()).await;
    device.send.unbounded_send(Ok(v4(ME, SITE))).unwrap();
    let out = citadel_sdk::vpn::citadel_vpn::Frame::Packet(v4(ME, SITE).0.freeze());
    assert_eq!(unframe(next(&mut exit.came).await), out, "the same tunnel");
}

/// Control: count at neither end, and the rates stay at nothing.
#[tokio::test(start_paused = true)]
async fn what_crosses_the_tunnel_is_measured_and_told_every_five_seconds() {
    let mut r = rig(true);
    let (_exit, device) = r.connected().await;
    assert_eq!(r.live().expect("it runs").sent_bps, None);
    device.send.unbounded_send(Ok(v4(ME, SITE))).unwrap();
    r.pass(7).await;
    let sent = r.live().expect("it runs").sent_bps.expect("measured");
    // Forty bytes in the five to six seconds between two reports.
    assert!((53..=64).contains(&sent), "{sent} bits per second");
    assert_eq!(r.live().expect("it runs").received_bps, Some(0));
    r.status.borrow_and_update();
    r.pass(7).await;
    assert!(r.status.has_changed().unwrap(), "nothing told in 7 s");
}

#[tokio::test]
async fn a_tunnel_that_is_off_measures_nothing() {
    let mut r = rig(true);
    let _ends = r.connected().await;
    r.ask(Ask::TurnOff);
    r.reaches(VpnState::Off).await;
    assert_eq!(r.live(), None);
}
