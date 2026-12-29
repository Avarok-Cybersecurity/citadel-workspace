//! Which volunteers A asks for a tunnel to C, and in what order.

use std::collections::HashMap;
use std::time::Duration;

use super::*;

const C: u64 = 3;
const NOW: Duration = Duration::from_secs(60);

/// A's view: each peer's leg, round trip (None: unmeasured), and whether it is at the gate.
#[derive(Clone, Default)]
struct View {
    peers: HashMap<u64, (LegState, Option<u64>, bool)>,
    gone: Vec<u64>,
}

impl View {
    fn with(mut self, peer: u64, leg: LegState, rtt_ms: Option<u64>, at_gate: bool) -> Self {
        let _ = self.peers.insert(peer, (leg, rtt_ms, at_gate));
        self
    }

    /// C reachable only through the server relay, at the gate.
    fn relayed_target() -> Self {
        Self::default().with(C, LegState::NotDirect, None, true)
    }
}

impl PeerDirectory for View {
    fn at_gate(&self, peer: u64) -> bool {
        self.peers.get(&peer).is_some_and(|p| p.2)
    }
    fn at_vpn_tag(&self, peer: u64) -> bool {
        self.at_gate(peer)
    }
    fn leg(&self, peer: u64) -> LegState {
        self.peers.get(&peer).map_or(LegState::NotMyPeer, |p| p.0)
    }
    fn leg_datagram(&self, _: u64) -> Option<usize> {
        Some(1252)
    }
    fn rtt(&self, peer: u64) -> Option<Duration> {
        self.peers.get(&peer)?.1.map(Duration::from_millis)
    }
    fn in_scope(&self, _: u64, _: &RelayScope) -> bool {
        true
    }
    fn live(&self, peer: u64) -> bool {
        self.peers.contains_key(&peer) && !self.gone.contains(&peer)
    }
}

fn direct(view: View, peer: u64, rtt_ms: u64) -> View {
    view.with(peer, LegState::Direct, Some(rtt_ms), true)
}

fn try_for(view: &View, volunteers: &[(u64, Headroom)]) -> Vec<u64> {
    forwarders_to_try(C, volunteers, view, &AvoidedVolunteers::default(), NOW)
}

#[test]
fn volunteers_are_tried_fastest_first_then_roomiest() {
    let view = direct(
        direct(direct(View::relayed_target(), 10, 40), 11, 20),
        12,
        20,
    );
    let volunteers = [
        (10, Headroom::High),
        (11, Headroom::Low),
        (12, Headroom::High),
    ];
    assert_eq!(try_for(&view, &volunteers), vec![12, 11, 10]);
}

#[test]
fn a_volunteer_without_a_measured_direct_route_is_left_out() {
    let view = View::relayed_target()
        .with(10, LegState::Direct, None, true)
        .with(11, LegState::NotDirect, Some(5), true);
    let volunteers = [(10, Headroom::High), (11, Headroom::High)];
    assert!(try_for(&view, &volunteers).is_empty());
}

#[test]
fn a_volunteer_below_the_gate_or_unknown_is_left_out() {
    let view = View::relayed_target().with(10, LegState::Direct, Some(5), false);
    let volunteers = [(10, Headroom::High), (99, Headroom::High)];
    assert!(try_for(&view, &volunteers).is_empty());
}

#[test]
fn the_target_is_never_its_own_volunteer() {
    let view = View::relayed_target().with(C, LegState::NotDirect, Some(5), true);
    assert!(try_for(&view, &[(C, Headroom::High)]).is_empty());
}

#[test]
fn a_target_already_direct_below_the_gate_or_gone_gets_no_tunnel() {
    let volunteers = [(10, Headroom::High)];
    let reached = direct(View::default(), 10, 5).with(C, LegState::Direct, Some(5), true);
    assert!(try_for(&reached, &volunteers).is_empty());
    let old = direct(View::default(), 10, 5).with(C, LegState::NotDirect, None, false);
    assert!(try_for(&old, &volunteers).is_empty());
    let mut gone = direct(View::relayed_target(), 10, 5);
    gone.gone.push(C);
    assert!(try_for(&gone, &volunteers).is_empty());
    let unknown = direct(View::default(), 10, 5);
    assert!(try_for(&unknown, &volunteers).is_empty());
}

#[test]
fn an_avoided_volunteer_is_skipped_for_that_target_only() {
    let view = direct(direct(View::relayed_target(), 10, 5), 11, 50);
    let mut avoided = AvoidedVolunteers::default();
    avoided.avoid(10, C, NOW);
    avoided.avoid(11, 4, NOW);
    let volunteers = [(10, Headroom::High), (11, Headroom::High)];
    assert_eq!(
        forwarders_to_try(C, &volunteers, &view, &avoided, NOW),
        vec![11]
    );
}
