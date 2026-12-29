//! A leg that stops being usable closes its tunnels, and the other end is told.

use super::node_fixtures::*;
use super::*;
use core::time::Duration;

fn tunnel_up() -> World {
    let mut w = world();
    w.attempt();
    assert_eq!(w.ready.len(), 1);
    w
}

fn legs_changed(w: &mut World) -> NodeStep {
    let dir = w.dirs[&B].clone();
    w.nodes.get_mut(&B).unwrap().on_legs_changed(&dir, MS(20))
}

fn assert_closed_towards(step: &NodeStep, survivor: u64) {
    match step.events.as_slice() {
        [VolunteerEvent::TunnelClosed(c)] => assert_eq!(c.reason, TunnelCloseReason::LegLost),
        other => panic!("{other:?}"),
    }
    match step.out.as_slice() {
        [Outbound {
            to,
            msg: VolunteerControl::TunnelClose { .. },
            ..
        }] => {
            assert_eq!(*to, survivor)
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn healthy_legs_close_nothing() {
    let mut w = tunnel_up();
    assert_eq!(legs_changed(&mut w), NodeStep::default());
}

#[test]
fn a_leg_that_is_no_longer_direct_closes_its_tunnel() {
    let mut w = tunnel_up();
    w.dirs.get_mut(&B).unwrap().direct.remove(&C);
    let step = legs_changed(&mut w);
    assert_closed_towards(&step, A);
    assert_eq!(legs_changed(&mut w), NodeStep::default(), "closed once");
}

#[test]
fn a_leg_whose_datagram_shrinks_below_quics_minimum_closes_its_tunnel() {
    let mut w = tunnel_up();
    w.dirs.get_mut(&B).unwrap().datagram = 1204;
    let step = legs_changed(&mut w);
    match step.events.as_slice() {
        [VolunteerEvent::TunnelClosed(c)] => assert_eq!(c.reason, TunnelCloseReason::LegLost),
        other => panic!("{other:?}"),
    }
    assert!(
        step.out.is_empty(),
        "both legs fell below: nobody is left to tell"
    );
}

#[test]
fn the_minimum_itself_is_still_usable() {
    let mut w = tunnel_up();
    w.dirs.get_mut(&B).unwrap().datagram = 1205;
    assert_eq!(legs_changed(&mut w), NodeStep::default());
}

/// A directory that reports a datagram for a leg it says is not direct: the leg is still lost.
struct SizedButRelayed<'a>(&'a Dir);

impl PeerDirectory for SizedButRelayed<'_> {
    fn at_gate(&self, peer: u64) -> bool {
        self.0.at_gate(peer)
    }
    fn at_vpn_tag(&self, peer: u64) -> bool {
        self.0.at_vpn_tag(peer)
    }
    fn leg(&self, peer: u64) -> LegState {
        self.0.leg(peer)
    }
    fn leg_datagram(&self, _: u64) -> Option<usize> {
        Some(self.0.datagram)
    }
    fn rtt(&self, peer: u64) -> Option<Duration> {
        self.0.rtt(peer)
    }
    fn in_scope(&self, peer: u64, scope: &RelayScope) -> bool {
        self.0.in_scope(peer, scope)
    }
    fn live(&self, peer: u64) -> bool {
        self.0.live(peer)
    }
}

#[test]
fn a_relayed_leg_is_lost_whatever_datagram_it_reports() {
    let mut w = tunnel_up();
    w.dirs.get_mut(&B).unwrap().direct.remove(&C);
    let dir = w.dirs[&B].clone();
    let step = w
        .nodes
        .get_mut(&B)
        .unwrap()
        .on_legs_changed(&SizedButRelayed(&dir), MS(20));
    assert_closed_towards(&step, A);
}
