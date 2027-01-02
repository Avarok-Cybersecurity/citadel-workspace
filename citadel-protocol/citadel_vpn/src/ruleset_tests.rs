use super::*;
use crate::net::IpNet;

fn own() -> OwnNetworks {
    OwnNetworks::default()
}

pub(crate) fn rules() -> ExitRules {
    ExitRules {
        v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
        v6_prefix: None,
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        block_private_destinations: true,
        block_outgoing_mail: true,
        blocked_ports: vec![],
        new_connections_per_second: 50,
        new_connections_per_second_total: 500,
        tracked_connections: 2000,
        tracked_connections_total: 8000,
        masquerade_ports: MasqueradePorts::Any,
    }
}

#[test]
fn renders_the_default_policy() {
    let t = ruleset(&rules(), &own(), "citun0", "eth0").unwrap();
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
    let t = ruleset(&r, &own(), "citun0", "eth0").unwrap();
    assert!(t.contains("ip6 saddr fd00:77::/64 oifname \"eth0\" masquerade"));
    assert!(t.contains("ip saddr 10.77.0.0/16 oifname \"eth0\" masquerade"));
    assert!(t.contains("meter citadel_vpn_rate6 { ip6 saddr limit rate over 50/second }"));
    assert!(t.contains("meter citadel_vpn_ct6 { ip6 saddr ct count over 2000 }"));
    assert!(t.contains("meter citadel_vpn_rate { ip saddr limit rate over 50/second }"));
    assert!(t.contains("ip6 daddr fd00:53::1 udp dport 53 oifname \"eth0\" accept"));
    assert_eq!(t.matches('{').count(), t.matches('}').count());
}

#[test]
fn a_v6_only_exit_renders_no_v4_nat_or_limits() {
    let mut r = rules();
    r.v4_pool = None;
    r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
    let t = ruleset(&r, &own(), "citun0", "eth0").unwrap();
    assert!(!t.contains("ip saddr"));
    assert!(t.contains("ip6 saddr fd00:77::/64"));
}

#[test]
fn what_the_operator_turned_off_is_not_rendered() {
    let mut r = rules();
    r.block_outgoing_mail = false;
    r.block_private_destinations = false;
    let t = ruleset(&r, &own(), "citun0", "eth0").unwrap();
    assert!(!t.contains("dport 25"));
    assert!(!t.contains("10.0.0.0/8") && !t.contains("fc00:"));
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
            ruleset(&rules(), &own(), bad, "eth0"),
            Err(RulesetError::DeviceName(bad.into()))
        );
    }
    let mut r = rules();
    r.v4_pool = None;
    assert_eq!(
        ruleset(&r, &own(), "citun0", "eth0"),
        Err(RulesetError::NoPool)
    );
}

#[test]
fn a_masquerade_range_translates_tcp_and_udp_into_it_and_the_rest_as_before() {
    let mut r = rules();
    r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
    r.masquerade_ports = MasqueradePorts::Range {
        first: 10000,
        last: 48999,
    };
    let t = ruleset(&r, &own(), "citun0", "eth0").unwrap();
    let ranged =
        "oifname \"eth0\" meta l4proto { tcp, udp } masquerade to :10000-48999 fully-random\n";
    assert!(t.contains(&format!("    ip saddr 10.77.0.0/16 {ranged}")));
    assert!(t.contains(&format!("    ip6 saddr fd00:77::/64 {ranged}")));
    // ICMP has no ports: it is still translated, after the ranged rule.
    let any = t
        .find("ip saddr 10.77.0.0/16 oifname \"eth0\" masquerade\n")
        .unwrap();
    assert!(t.find("masquerade to :10000-48999").unwrap() < any);
    let plain = ruleset(&rules(), &own(), "citun0", "eth0").unwrap();
    assert!(!plain.contains("masquerade to"));
}

#[test]
fn a_masquerade_range_that_is_empty_or_starts_at_zero_is_refused() {
    for (first, last) in [(0, 100), (2000, 1999)] {
        let mut r = rules();
        r.masquerade_ports = MasqueradePorts::Range { first, last };
        assert_eq!(
            ruleset(&r, &own(), "citun0", "eth0"),
            Err(RulesetError::MasqueradePorts { first, last })
        );
    }
}

/// Every range that is no place on the internet, and those that only carry another address
/// inside: an address in one of them reaches a network the client named in the other form.
#[test]
fn what_is_no_place_on_the_internet_is_blocked_by_name() {
    let read = |net: &str| {
        let (addr, prefix) = net.split_once('/')?;
        IpNet::new(addr.parse().ok()?, prefix.parse().ok()?).ok()
    };
    let t = ruleset(&rules(), &own(), "citun0", "eth0").unwrap();
    for net in [
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "192.0.0.0/24",
        "198.18.0.0/15",
        "240.0.0.0/4",
        "::/128",
        "::ffff:0:0/96",
        "64:ff9b::/96",
        "64:ff9b:1::/48",
        "2001::/32",
        "2002::/16",
    ] {
        let blocked = read(net).unwrap();
        let blocked = t
            .lines()
            .filter(|l| l.contains(" daddr {") && l.ends_with(" drop"))
            .any(|l| l.split([' ', ',']).any(|word| read(word) == Some(blocked)));
        assert!(blocked, "{net} is not blocked:\n{t}");
    }
}

#[test]
fn the_machines_own_networks_are_blocked_before_any_other_rule_lets_them_pass() {
    let nets = ["2003:e1:1::/64", "203.0.113.7/32"].map(|n| {
        let (addr, prefix) = n.split_once('/').unwrap();
        IpNet::new(addr.parse().unwrap(), prefix.parse().unwrap()).unwrap()
    });
    let t = ruleset(&rules(), &OwnNetworks::new(&nets), "citun0", "eth0").unwrap();
    assert!(t.contains(
        "  set own4 {\n    type ipv4_addr; flags interval; elements = { 203.0.113.7/32 }\n  }\n"
    ));
    assert!(t.contains(
        "  set own6 {\n    type ipv6_addr; flags interval; elements = { 2003:e1:1::/64 }\n  }\n"
    ));
    let at = |text: &str| {
        t.find(text)
            .unwrap_or_else(|| panic!("no {text:?} in\n{t}"))
    };
    let passes = at("iifname \"citun0\" oifname \"eth0\" accept");
    // A connection opened before the machine joined the network is not let on either.
    let open = at("oifname \"citun0\" ct state established,related accept");
    for drop in [
        "iifname \"citun0\" ip daddr @own4 drop",
        "iifname \"citun0\" ip6 daddr @own6 drop",
    ] {
        assert!(at(drop) < passes, "{drop}");
    }
    assert!(open < passes);
    assert!(!t.contains("\n    ct state established,related accept"));
    let mut open_to_all = rules();
    open_to_all.block_private_destinations = false;
    let t = ruleset(&open_to_all, &OwnNetworks::new(&nets), "citun0", "eth0").unwrap();
    assert!(!t.contains("daddr @own"));
}

/// An operator who opens private destinations never means their cloud's credentials.
#[test]
fn metadata_and_link_local_stay_blocked_with_private_destinations_open() {
    let mut open = rules();
    open.block_private_destinations = false;
    let t = ruleset(&open, &own(), "citun0", "eth0").unwrap();
    let passes = t.find("oifname \"eth0\" accept\n    iifname \"citun0\" drop");
    for drop in [
        "ip daddr { 100.100.100.200/32, 168.63.129.16/32, 169.254.0.0/16 } drop",
        "ip6 daddr { 64:ff9b:0:0:0:0:a9fe:0/112, fd00:ec2:0:0:0:0:0:254/128, ",
    ] {
        let at = t.find(drop);
        assert!(at.is_some() && at < passes, "{drop} in\n{t}");
    }
}

/// The granted resolver may stand in one of the machine's own networks, which can change while
/// the exit runs.
#[test]
fn every_granted_resolver_is_asked_before_the_own_networks_are_blocked() {
    let t = ruleset(&rules(), &own(), "citun0", "eth0").unwrap();
    let asked = t
        .find("ip daddr 9.9.9.9 udp dport 53 oifname \"eth0\" accept")
        .unwrap();
    assert!(asked < t.find("@own4 drop").unwrap());
}

/// Each client's own limit is spent first, so what it refuses takes nothing from the others.
/// Names asked of the resolver count too.
#[test]
fn all_clients_together_have_a_limit_behind_each_ones_own() {
    let mut r = rules();
    r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
    let t = ruleset(&r, &own(), "citun0", "eth0").unwrap();
    let at = |text: &str| {
        t.find(text)
            .unwrap_or_else(|| panic!("no {text:?} in\n{t}"))
    };
    let rate = at(
        "    iifname \"citun0\" ct state new limit rate over 500/second burst 500 packets drop\n",
    );
    let open = at("    iifname \"citun0\" ct state new ct count over 8000 drop\n");
    assert!(at("citadel_vpn_rate6") < rate && at("citadel_vpn_ct6") < rate);
    assert!(rate < open);
    assert!(open < at("udp dport 53 oifname \"eth0\" accept"));
}

/// Forwarded traffic leaving by the exit's own device would go back to its clients.
#[test]
fn an_uplink_that_is_the_exits_own_device_is_refused() {
    let refused = ruleset(&rules(), &own(), "citun0", "citun0");
    assert_eq!(refused, Err(RulesetError::UplinkIsTheDevice));
}
