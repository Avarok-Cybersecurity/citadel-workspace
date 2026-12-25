use super::*;
use citadel_types::proto::{PathClasses, PathRule};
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

#[test]
fn ordinary_packets_are_relayed_whatever_the_policy() {
    let relay = ServerVpnRelay::default();
    for p in [None, Some(policy(false)), Some(policy(true))] {
        assert_eq!(
            relay.admit((primary::UDP, udp::STREAM), 1, 1200, p.as_ref()),
            Ok(())
        );
        assert_eq!(
            relay.admit((primary::GROUP_PACKET, udp::VPN), 1, 1200, p.as_ref()),
            Ok(())
        );
    }
    assert_eq!(relay.drops(), VpnDrops::default());
}

#[test]
fn a_vpn_packet_needs_the_admins_choice_and_the_feature() {
    let relay = ServerVpnRelay::default();
    assert!(!relay.through_relays(), "off until the admin allows it");
    assert_eq!(relay.admit(VPN, 1, 100, None), Err(VpnDrop::RelayOff));
    assert_eq!(
        relay.admit(VPN, 1, 100, Some(&policy(false))),
        Err(VpnDrop::RelayOff)
    );
    relay.allow_through_relays(true);
    let allowed = relay.admit(VPN, 1, 100, Some(&policy(false)));
    match cfg!(feature = "vpn") {
        true => assert_eq!(allowed, Ok(())),
        false => assert_eq!(allowed, Err(VpnDrop::RelayOff)),
    }
    relay.allow_through_relays(false);
    assert_eq!(
        relay.admit(VPN, 1, 100, Some(&policy(false))),
        Err(VpnDrop::RelayOff)
    );
}

/// Decision 8: with the admin's switch off, an operator's `Vpn` class on the server relay does
/// not carry VPN; the clients are sent the same answer their datagram pairs read.
#[test]
fn the_admins_choice_is_what_relays_and_what_clients_are_sent() {
    let relay = ServerVpnRelay::default();
    let base = policy(true);
    assert_eq!(
        relay.admit(VPN, 1, 100, Some(&base)),
        Err(VpnDrop::RelayOff)
    );
    assert!(!server_relays_vpn(relay.policy(Some(&base)).as_ref()));
    let other_session = relay.clone();
    relay.allow_through_relays(true);
    let sent = other_session.policy(Some(&policy(false)));
    let sent_carries = sent.as_ref().is_some_and(|p| {
        let rule = p.rule(PathKind::ServerRelay);
        rule.classes.contains(PathClass::Vpn)
            && p.rule(PathKind::Turn).classes.contains(PathClass::Vpn)
    });
    assert_eq!(
        sent_carries,
        cfg!(feature = "vpn"),
        "every session sees the change: {sent:?}"
    );
    assert_eq!(server_relays_vpn(sent.as_ref()), cfg!(feature = "vpn"));
    assert_eq!(relay.policy(None), None);
}

/// The policy clients are sent puts VPN on even the direct path only in a build with VPN (8b).
#[test]
fn only_a_build_with_vpn_sends_the_vpn_class_at_all() {
    let sent = ServerVpnRelay::default()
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

#[cfg(feature = "vpn")]
#[test]
fn the_servers_vpn_limits_are_shared_by_its_sessions() {
    use citadel_types::proto::volunteer::{Bound, ResourceLimit};
    // 8 kbit/s = 1000 bytes a second for any one client; 16 in all.
    let limits = VpnRelayLimits {
        bandwidth_kbps: ResourceLimit {
            total: Bound::AtMost(16),
            per_peer: Bound::AtMost(8),
        },
    };
    let (one_session, other_session) = {
        let relay = ServerVpnRelay::new(limits);
        relay.allow_through_relays(true);
        (relay.clone(), relay)
    };
    let p = Some(policy(false));
    assert_eq!(one_session.admit(VPN, 1, 1000, p.as_ref()), Ok(()));
    assert_eq!(
        other_session.admit(VPN, 1, 10, p.as_ref()),
        Err(VpnDrop::OverMember)
    );
    assert_eq!(other_session.admit(VPN, 2, 1000, p.as_ref()), Ok(()));
    assert_eq!(
        one_session.admit(VPN, 3, 10, p.as_ref()),
        Err(VpnDrop::OverTotal)
    );
    let drops = VpnDrops {
        over_member: 1,
        over_total: 1,
        ..VpnDrops::default()
    };
    assert_eq!(one_session.drops(), drops);
}
