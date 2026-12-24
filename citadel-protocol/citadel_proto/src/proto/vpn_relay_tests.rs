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
fn a_vpn_packet_needs_the_admins_policy_and_the_feature() {
    let relay = ServerVpnRelay::default();
    assert_eq!(relay.admit(VPN, 1, 100, None), Err(VpnDrop::RelayOff));
    assert_eq!(
        relay.admit(VPN, 1, 100, Some(&policy(false))),
        Err(VpnDrop::RelayOff)
    );
    let allowed = relay.admit(VPN, 1, 100, Some(&policy(true)));
    match cfg!(feature = "vpn") {
        true => assert_eq!(allowed, Ok(())),
        false => assert_eq!(allowed, Err(VpnDrop::RelayOff)),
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
        (relay.clone(), relay)
    };
    let p = Some(policy(true));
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
