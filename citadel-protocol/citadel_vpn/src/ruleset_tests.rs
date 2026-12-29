use super::*;
use crate::net::IpNet;

fn rules() -> ExitRules {
    ExitRules {
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        block_private_destinations: true,
        block_outgoing_mail: true,
        blocked_ports: vec![],
        new_connections_per_second: 50,
        tracked_connections: 2000,
        masquerade_ports: MasqueradePorts::Any,
    }
}

#[test]
fn renders_the_default_policy() {
    let t = ruleset(&rules(), "citun0", "eth0").unwrap();
    assert!(t.starts_with("table inet citadel_vpn {"));
    assert!(t.contains("tcp dport 25 drop"));
    assert!(t.contains("169.254.0.0/16"));
    assert!(t.contains("ip saddr 10.77.0.0/16 oifname \"eth0\" masquerade"));
    // The host's other forwards (containers, its own routing) are left to its own rules.
    assert!(t.contains("forward priority 0; policy accept;"));
    assert!(!t.contains("policy drop"));
    assert!(t.contains("    iifname \"citun0\" drop\n    oifname \"citun0\" drop\n"));
    assert_eq!(t.matches('{').count(), t.matches('}').count());
}

#[test]
fn a_dual_stack_exit_gets_v6_nat_limits_and_blocks_beside_v4() {
    let mut r = rules();
    r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
    r.resolvers.push("fd00:53::1".parse().unwrap());
    let t = ruleset(&r, "citun0", "eth0").unwrap();
    assert!(t.contains("ip6 saddr fd00:77::/64 oifname \"eth0\" masquerade"));
    assert!(t.contains("ip saddr 10.77.0.0/16 oifname \"eth0\" masquerade"));
    assert!(t.contains("meter citadel_vpn_rate6 { ip6 saddr limit rate over 50/second }"));
    assert!(t.contains("meter citadel_vpn_ct6 { ip6 saddr ct count over 2000 }"));
    assert!(t.contains("meter citadel_vpn_rate { ip saddr limit rate over 50/second }"));
    assert!(t.contains("ip6 daddr { ::1/128, fc00::/7, fe80::/10, ff00::/8 } drop"));
    assert!(t.contains("ip6 daddr fd00:53::1 udp dport 53 accept"));
    assert_eq!(t.matches('{').count(), t.matches('}').count());
}

#[test]
fn a_v6_only_exit_renders_no_v4_nat_or_limits() {
    let mut r = rules();
    r.v4_pool = None;
    r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
    let t = ruleset(&r, "citun0", "eth0").unwrap();
    assert!(!t.contains("ip saddr"));
    assert!(t.contains("ip6 saddr fd00:77::/64"));
}

#[test]
fn what_the_operator_turned_off_is_not_rendered() {
    let mut r = rules();
    r.block_outgoing_mail = false;
    r.block_private_destinations = false;
    let t = ruleset(&r, "citun0", "eth0").unwrap();
    assert!(!t.contains("dport 25"));
    assert!(!t.contains("169.254.0.0/16"));
}

#[test]
fn device_names_cannot_inject_rules() {
    for bad in [
        "",
        "eth0\"; flush ruleset",
        "ETH0",
        "a-very-long-device-name",
    ] {
        assert_eq!(
            ruleset(&rules(), bad, "eth0"),
            Err(RulesetError::DeviceName(bad.into()))
        );
    }
    let mut r = rules();
    r.v4_pool = None;
    assert_eq!(ruleset(&r, "citun0", "eth0"), Err(RulesetError::NoPool));
}

#[test]
fn a_masquerade_range_translates_tcp_and_udp_into_it_and_the_rest_as_before() {
    let mut r = rules();
    r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
    r.masquerade_ports = MasqueradePorts::Range {
        first: 10000,
        last: 48999,
    };
    let t = ruleset(&r, "citun0", "eth0").unwrap();
    let ranged =
        "oifname \"eth0\" meta l4proto { tcp, udp } masquerade to :10000-48999 fully-random\n";
    assert!(t.contains(&format!("    ip saddr 10.77.0.0/16 {ranged}")));
    assert!(t.contains(&format!("    ip6 saddr fd00:77::/64 {ranged}")));
    // ICMP has no ports: it is still translated, after the ranged rule.
    let any = t
        .find("ip saddr 10.77.0.0/16 oifname \"eth0\" masquerade\n")
        .unwrap();
    assert!(t.find("masquerade to :10000-48999").unwrap() < any);
    let plain = ruleset(&rules(), "citun0", "eth0").unwrap();
    assert!(!plain.contains("masquerade to"));
}

#[test]
fn a_masquerade_range_that_is_empty_or_starts_at_zero_is_refused() {
    for (first, last) in [(0, 100), (2000, 1999)] {
        let mut r = rules();
        r.masquerade_ports = MasqueradePorts::Range { first, last };
        assert_eq!(
            ruleset(&r, "citun0", "eth0"),
            Err(RulesetError::MasqueradePorts { first, last })
        );
    }
}
