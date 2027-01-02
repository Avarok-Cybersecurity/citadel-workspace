use citadel_vpn::{FirewallRule, IpNet};

use crate::core::rules::Rules;
use crate::core::{nft, pf};

/// The agent's group.
const AGENT: Option<u32> = Some(987);

fn rules(device: Option<&str>, all: bool) -> Rules {
    let resolvers = vec!["10.77.0.1".parse().unwrap()];
    let mut r = vec![FirewallRule::DnsOnlyTo { resolvers }];
    if all {
        r.push(FirewallRule::RefuseIpv6);
        r.push(FirewallRule::TunnelOnly {
            local_network: true,
        });
    }
    Rules {
        rules: r,
        device: device.map(str::to_owned),
        carriers: vec![
            "203.0.113.7".parse().unwrap(),
            "2001:db8::7".parse().unwrap(),
        ],
        reserved: vec![IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()],
    }
}

#[test]
fn the_nft_table_allows_only_the_fixed_exceptions_and_the_tunnel() {
    let t = nft::render(&rules(Some("citvpn0"), true), AGENT)
        .unwrap()
        .unwrap();
    let lines: Vec<&str> = t.lines().map(str::trim).collect();
    let at = |needle: &str| {
        lines
            .iter()
            .position(|l| l.contains(needle))
            .unwrap_or_else(|| panic!("{needle} in\n{t}"))
    };
    // First match wins, so the order is the policy.
    assert!(
        at("oifname \"lo\" accept")
            < at("oifname != \"citvpn0\" meta l4proto { tcp, udp } th dport { 53, 853 } drop")
    );
    let own = "oifname != \"citvpn0\" meta l4proto { tcp, udp } meta skgid 987 accept";
    assert!(at("oifname \"lo\" accept") < at(own) && at(own) < at("th dport { 53, 853 } drop"));
    assert!(!t.contains("203.0.113.7"), "an address is anyone's");
    // No v6 resolver was granted: every v6 DNS query is dropped.
    at("meta nfproto ipv6 meta l4proto");
    assert!(at("reject with icmpv6 type no-route") < at("oifname \"citvpn0\" accept"));
    assert!(at("ip daddr { 10.77.0.0/16 } reject") < at("ip daddr { 10.0.0.0/8, "));
    let everything_else = lines
        .iter()
        .position(|l| *l == "reject with icmpx type admin-prohibited");
    assert!(Some(at("oifname \"citvpn0\" accept")) < everything_else);
    assert_eq!(lines.last(), Some(&"}"));
    assert_eq!(t.matches('{').count(), t.matches('}').count());
}

#[test]
fn without_the_device_nothing_but_the_exceptions_leaves() {
    let p = pf::render(&rules(None, true)).unwrap().unwrap();
    assert!(!p.contains("citvpn0") && !p.contains("on !") && p.contains("203.0.113.7"));
    let t = nft::render(&rules(None, true), AGENT).unwrap().unwrap();
    assert!(!t.contains("citvpn0") && !t.contains("!= \""));
    assert!(t.contains("    meta l4proto { tcp, udp } th dport { 53, 853 } drop\n"));
    assert!(t.contains("    meta l4proto { tcp, udp } meta skgid 987 accept\n"));
    let nobody = nft::render(&rules(None, true), None).unwrap().unwrap();
    assert!(!nobody.contains("skgid"));
}

#[test]
fn the_pf_anchor_has_the_same_order() {
    let t = pf::render(&rules(Some("utun7"), true)).unwrap().unwrap();
    let at = |needle: &str| t.find(needle).unwrap_or_else(|| panic!("{needle} in\n{t}"));
    assert!(
        at("pass quick on lo0") < at("pass out quick on utun7 proto { tcp udp } to <citadel_dns>")
    );
    assert!(
        at("to <citadel_dns> port")
            < at("block return out quick proto { tcp udp } to any port { 53 853 }")
    );
    assert!(at("pass out quick to <citadel_carriers>") < at("block return out quick inet6 all"));
    assert!(at("block return out quick inet6 all") < at("pass out quick on utun7 all"));
    assert!(at("pass out quick on utun7 all") < at("block return out quick all"));
}

#[test]
fn a_split_tunnel_blocks_only_dns() {
    let t = nft::render(&rules(Some("citvpn0"), false), AGENT)
        .unwrap()
        .unwrap();
    assert!(!t.contains("reject") && !t.contains("203.0.113.7"));
    assert!(t.contains("daddr != { 10.77.0.1 } drop"));
}

#[test]
fn no_rules_is_no_table_and_a_bad_name_is_refused() {
    let none = Rules {
        rules: vec![],
        device: None,
        carriers: vec![],
        reserved: vec![],
    };
    assert_eq!(nft::render(&none, AGENT), Ok(None));
    assert_eq!(pf::render(&none), Ok(None));
    for bad in ["x\" accept", "a b", ""] {
        assert!(nft::render(&rules(Some(bad), true), AGENT).is_err());
        assert!(pf::render(&rules(Some(bad), true)).is_err());
    }
}

#[test]
fn removing_the_table_never_depends_on_it_being_there() {
    let removal = nft::replace_script("");
    let declare = removal.find("table inet citadel_vpn_client\n");
    let delete = removal.find("delete table inet citadel_vpn_client\n");
    assert!(
        matches!((declare, delete), (Some(a), Some(b)) if a < b),
        "{removal}"
    );
    assert!(removal.ends_with("delete table inet citadel_vpn_client\n"));
    let t = nft::render(&rules(Some("citvpn0"), true), AGENT)
        .unwrap()
        .unwrap();
    assert!(
        nft::replace_script(&t).ends_with(&t),
        "the new table after the delete"
    );
}

/// Whoever runs the VPN server is at the other end of the tunnel: what this computer did not ask
/// for never reaches a program on it, nor another computer behind it.
#[test]
fn only_answers_come_in_from_the_tunnel() {
    for all in [true, false] {
        let t = nft::render(&rules(Some("citvpn0"), all), AGENT)
            .unwrap()
            .unwrap();
        for hook in ["input", "forward"] {
            let chain = t.split(&format!("chain {hook} {{")).nth(1).unwrap_or("");
            let chain = chain.split("\n  }").next().unwrap();
            let answers = chain.find("iifname \"citvpn0\" ct state established,related accept");
            let rest = chain.find("iifname \"citvpn0\" drop");
            assert!(answers.is_some() && answers < rest, "{hook} in\n{t}");
        }
        let p = pf::render(&rules(Some("utun7"), all)).unwrap().unwrap();
        let asked = p.find("pass out quick on utun7 all keep state (if-bound)");
        assert!(asked.is_some(), "a state for the answers in\n{p}");
        assert!(p.contains("block drop in quick on utun7 all"), "{p}");
    }
    let t = nft::render(&rules(None, true), AGENT).unwrap().unwrap();
    assert!(!t.contains("iifname"), "no tunnel, nothing comes from it");
}
