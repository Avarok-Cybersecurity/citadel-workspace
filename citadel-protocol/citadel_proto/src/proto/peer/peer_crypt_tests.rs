//! A pair's direct step follows the per-family verdict (plan 18.4): two unpredictable IPv4 NATs
//! keep a direct step when both ends have an external IPv6 address.

use super::PeerNatInfo;
use crate::proto::peer::p2p_outcome::PathStage;
use crate::proto::peer::p2p_plan::plan_p2p;
use citadel_wire::nat_identification::{IpAddressInfo, IpTranslation, NatType, PortTranslation};

fn unpredictable(external_ipv6: Option<&str>) -> NatType {
    NatType {
        ip_translation: IpTranslation::Unpredictable,
        port_translation: PortTranslation::Unpredictable,
        ip_info: Some(IpAddressInfo {
            internal_ip: "10.0.0.2".parse().unwrap(),
            external_ipv6: external_ipv6.map(|ip| ip.parse().unwrap()),
        }),
        is_ipv6_enabled: true,
    }
}

fn peer(nat: NatType) -> PeerNatInfo {
    PeerNatInfo {
        peer_remote_addr_visible_from_server: "203.0.113.9:5000".parse().unwrap(),
        peer_nat: nat,
        tls_domain: None,
    }
}

/// Control: compute `needs_turn` from `stun_compatible` alone, as before, and the pair loses its
/// direct step.
#[test]
fn unpunchable_ipv4_with_ipv6_on_both_ends_keeps_the_direct_step() {
    let local = unpredictable(Some("2001:db8::a"));
    let (needs_turn, _) =
        peer(unpredictable(Some("2001:db8::b"))).generate_proper_listener_connect_addr(&local);
    assert!(!needs_turn);
    assert!(plan_p2p(needs_turn, None).tries(PathStage::Direct));
}

#[test]
fn unpunchable_ipv4_without_ipv6_on_the_peer_has_no_direct_step() {
    let local = unpredictable(Some("2001:db8::a"));
    let (needs_turn, _) = peer(unpredictable(None)).generate_proper_listener_connect_addr(&local);
    assert!(needs_turn);
    assert!(!plan_p2p(needs_turn, None).tries(PathStage::Direct));
}
