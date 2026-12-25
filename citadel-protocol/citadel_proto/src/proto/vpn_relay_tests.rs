use super::*;
use crate::proto::packet_processor::raw_primary_packet::ReceivePortType;
use citadel_types::proto::{PathClass, PathClasses, PathKind, PathRule};
use std::time::Duration;

fn policy(relay_carries_vpn: bool) -> PathPolicy {
    let vpn = PathClasses::of(&[PathClass::Vpn]);
    let rules = PathKind::ALL
        .into_iter()
        .map(|kind| PathRule {
            kind,
            enabled: true,
            attempt_timeout: Duration::from_secs(5),
            cost_weight: 1,
            classes: match kind == PathKind::ServerRelay && relay_carries_vpn {
                true => PathClasses::ALL.union(vpn),
                false => PathClasses::ALL,
            },
        })
        .collect();
    PathPolicy::new(rules, PathClasses::NONE).unwrap()
}

const VPN: (u8, u8) = (primary::UDP, udp::VPN);
const PORTS: [ReceivePortType; 2] = [
    ReceivePortType::OrderedReliable,
    ReceivePortType::UnorderedUnreliable,
];

#[test]
fn ordinary_packets_are_relayed_on_the_port_they_came_by_and_not_counted() {
    let drops = ServerRelayVpnDrops::default();
    for port in PORTS {
        assert_eq!(
            drops.forwards(port, (primary::UDP, udp::STREAM), 1200),
            Some(port)
        );
        assert_eq!(
            drops.forwards(port, (primary::GROUP_PACKET, 0), 1200),
            Some(port)
        );
    }
    assert_eq!(drops.dropped(), VpnRelayDropped::default());
}

/// The relay drops and counts every VPN-tagged packet, on the reliable port as on the unreliable
/// one, with the admin's switch on: nothing opens it. Its sessions share the count.
///
/// Control: forward a tagged packet received on the reliable port (an allow path) → red.
#[test]
fn every_vpn_tagged_packet_is_dropped_and_counted_on_both_ports_whatever_the_switch() {
    let switch = ServerVpnPolicy::default();
    let one_session = ServerRelayVpnDrops::default();
    let other_session = one_session.clone();
    for on in [false, true] {
        switch.allow_through_relays(on);
        for port in PORTS {
            assert_eq!(
                one_session.forwards(port, VPN, 1000),
                None,
                "{port:?}, switch {on}"
            );
            assert_eq!(
                other_session.forwards(port, VPN, 10),
                None,
                "{port:?}, switch {on}"
            );
        }
    }
    let expected = VpnRelayDropped {
        packets: 8,
        bytes: 4040,
    };
    assert_eq!(one_session.dropped(), expected);
}

/// Decision 8, as clients are sent it: the switch opens TURN, in a build with VPN, and never the
/// server's own relay, even where the operator put `Vpn` on it; every session sees a change.
#[test]
fn the_switch_opens_turn_and_never_the_server_relay() {
    let switch = ServerVpnPolicy::default();
    let other_session = switch.clone();
    let carries = |p: &PathPolicy, kind| p.rule(kind).classes.contains(PathClass::Vpn);
    let off = switch.policy(Some(&policy(true))).expect("a policy");
    assert!(!carries(&off, PathKind::Turn));
    switch.allow_through_relays(true);
    let on = other_session.policy(Some(&policy(true))).expect("a policy");
    assert_eq!(carries(&on, PathKind::Turn), cfg!(feature = "vpn"));
    assert!(!carries(&on, PathKind::ServerRelay));
    assert!(!carries(&off, PathKind::ServerRelay));
    assert_eq!(switch.policy(None), None);
}

/// The policy clients are sent puts VPN on even the direct path only in a build with VPN (8b).
#[test]
fn only_a_build_with_vpn_sends_the_vpn_class_at_all() {
    let sent = ServerVpnPolicy::default()
        .policy(Some(&policy(false)))
        .expect("a policy");
    for kind in [PathKind::Direct, PathKind::PeerRelay] {
        assert_eq!(
            sent.rule(kind).classes.contains(PathClass::Vpn),
            cfg!(feature = "vpn"),
            "{kind:?}"
        );
    }
}
