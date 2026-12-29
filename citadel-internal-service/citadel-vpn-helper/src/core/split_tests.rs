//! The rule of a tunnel for chosen networks (06 §6.5), in both renderings.

use citadel_vpn::{FirewallRule, IpNet};

use crate::core::packet::{agents_leaves, leaves};
use crate::core::pf;
use crate::core::rules::Rules;

fn rules(device: Option<&str>) -> Rules {
    let net = |a: &str, p| IpNet::new(a.parse().unwrap(), p).unwrap();
    Rules {
        rules: vec![FirewallRule::OnlyByTunnel {
            networks: vec![net("198.51.100.0", 24), net("2001:db8:77::", 48)],
        }],
        device: device.map(str::to_owned),
        // The agent's own server, inside a network the person chose.
        carriers: vec!["198.51.100.53".parse().unwrap()],
        reserved: vec![],
    }
}

#[test]
fn only_the_chosen_networks_are_kept_in_the_tunnel_in_both_firewalls() {
    for device in [Some("tun7"), None] {
        let r = rules(device);
        for port in [443, 53, 853] {
            for chosen in ["198.51.100.7", "2001:db8:77::7"] {
                assert!(!leaves(&r, "eth0", chosen, port), "{chosen}:{port}");
                assert_eq!(leaves(&r, "tun7", chosen, port), device.is_some());
            }
            for other in ["198.51.101.7", "192.168.1.1", "8.8.8.8", "2001:db8:78::7"] {
                assert!(leaves(&r, "eth0", other, port), "{other}:{port}");
            }
        }
        assert!(leaves(&r, "lo", "198.51.100.7", 443), "to itself");
    }
}

#[test]
fn the_agents_own_server_stays_reachable_inside_a_chosen_network() {
    for device in [Some("tun7"), None] {
        assert!(agents_leaves(&rules(device), "eth0", "198.51.100.53", 443));
    }
}

/// pf lets a state made on one interface carry the connection on any other by default.
#[test]
fn what_pf_remembers_of_the_tunnel_holds_only_in_the_tunnel() {
    let mut r = rules(Some("utun7"));
    r.rules = vec![
        FirewallRule::DnsOnlyTo {
            resolvers: vec!["10.77.0.1".parse().unwrap()],
        },
        FirewallRule::TunnelOnly {
            local_network: true,
        },
    ];
    let anchor = pf::render(&r).unwrap().unwrap();
    let mut seen = 0;
    for line in anchor
        .lines()
        .filter(|l| l.contains("pass out quick on utun7"))
    {
        assert!(line.ends_with("keep state (if-bound)"), "{line}");
        seen += 1;
    }
    assert_eq!(seen, 2, "DNS and everything else");
}

/// A chosen network inside the built-in local network ranges stays the tunnel's, in whichever
/// mode the two rules meet, and the rest of the local network is reached as before.
#[test]
fn a_chosen_network_wins_over_the_local_network_entry() {
    let office = IpNet::new("10.5.0.0".parse().unwrap(), 16).unwrap();
    let only = FirewallRule::OnlyByTunnel {
        networks: vec![office],
    };
    let lan = FirewallRule::TunnelOnly {
        local_network: true,
    };
    for device in [Some("tun7"), None] {
        for all in [vec![only.clone()], vec![only.clone(), lan.clone()]] {
            let mut r = rules(device);
            r.rules = all;
            assert!(!leaves(&r, "eth0", "10.5.3.4", 443), "{r:?}");
            for beside in ["10.6.3.4", "192.168.1.20"] {
                assert!(leaves(&r, "eth0", beside, 443), "{beside} {r:?}");
            }
        }
    }
}

/// The page's own connection to the agent and the agent's to its server are open before any rule
/// is: [`leaves`] asks about those too.
#[test]
fn a_connection_to_this_machine_or_the_server_outlives_the_rules_loading() {
    let lan = FirewallRule::TunnelOnly {
        local_network: true,
    };
    for device in [Some("tun7"), None] {
        let mut r = rules(device);
        r.rules = vec![lan.clone()];
        assert!(leaves(&r, "lo", "127.0.0.1", 12345), "the page's");
        assert!(
            agents_leaves(&r, "eth0", "198.51.100.53", 443),
            "the server's"
        );
    }
}
