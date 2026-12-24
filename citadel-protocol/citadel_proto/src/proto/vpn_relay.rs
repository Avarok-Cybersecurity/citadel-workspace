//! The server relay's one VPN rule (docs/plans/vpn/08-relay-and-paths.md §8.1, decision 8): a
//! packet tagged VPN is relayed only when this build has the `vpn` feature and the server's path
//! policy lets its own relay carry the `Vpn` class. The admin's choice is the policy, so there is
//! no second setting; the shipped policy leaves it out, which keeps VPN off our relays.

use crate::proto::packet::packet_flags::cmd::{aux::udp, primary};
use citadel_types::proto::vpn::forwards;
use citadel_types::proto::{PathClass, PathKind, PathPolicy};

/// Whether this server relays VPN-tagged packets between two of its clients.
pub(crate) fn server_relays_vpn(policy: Option<&PathPolicy>) -> bool {
    cfg!(feature = "vpn")
        && policy.is_some_and(|p| {
            let relay = p.rule(PathKind::ServerRelay);
            relay.enabled && relay.classes.contains(PathClass::Vpn)
        })
}

/// Whether a relayed packet with this header goes on. Everything but a VPN-tagged datagram does.
pub(crate) fn relay_forwards(cmd_primary: u8, cmd_aux: u8, policy: Option<&PathPolicy>) -> bool {
    let tagged_vpn = cmd_primary == primary::UDP && cmd_aux == udp::VPN;
    forwards(tagged_vpn, server_relays_vpn(policy))
}

#[cfg(test)]
mod tests {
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

    #[test]
    fn ordinary_packets_are_relayed_whatever_the_policy() {
        for p in [None, Some(policy(false)), Some(policy(true))] {
            assert!(relay_forwards(primary::UDP, udp::STREAM, p.as_ref()));
            assert!(relay_forwards(primary::GROUP_PACKET, udp::VPN, p.as_ref()));
        }
    }

    #[test]
    fn a_vpn_packet_needs_the_admins_policy_and_the_feature() {
        assert!(!relay_forwards(primary::UDP, udp::VPN, None));
        assert!(!relay_forwards(
            primary::UDP,
            udp::VPN,
            Some(&policy(false))
        ));
        assert_eq!(
            relay_forwards(primary::UDP, udp::VPN, Some(&policy(true))),
            cfg!(feature = "vpn")
        );
    }
}
