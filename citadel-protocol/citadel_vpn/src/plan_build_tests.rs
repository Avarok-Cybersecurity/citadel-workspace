use crate::frame::Grant;
use crate::net::IpNet;
use crate::offer::Records;
use crate::plan::*;
use crate::plan_build::*;

fn net(a: &str, p: u8) -> IpNet {
    IpNet::new(a.parse().unwrap(), p).unwrap()
}

fn grant(v6: bool) -> Grant {
    Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: v6.then(|| "fd77::9".parse().unwrap()),
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        routes: vec![net("0.0.0.0", 0), net("::", 0)],
        mtu: 1280,
        round: 0,
        records: Records::Counts,
    }
}

fn choices(send_through: SendThrough) -> ClientChoices {
    ClientChoices {
        send_through,
        local_network: true,
        on_agent_gone: OnAgentGone::Hold,
        accept_overlap: false,
    }
}

const LAN: &str = "192.168.1.0";

#[test]
fn a_full_tunnel_adds_the_halves_and_blocks_leaks() {
    let p = plan(&grant(false), &choices(SendThrough::All), &[net(LAN, 24)]).unwrap();
    assert_eq!(p.steps[0], Step::OpenDevice { mtu: 1280 });
    let tunnel_routes: Vec<_> = p
        .steps
        .iter()
        .filter_map(|s| match s {
            Step::AddRoute {
                net,
                via: Via::Tunnel,
            } => Some(*net),
            _ => None,
        })
        .collect();
    assert_eq!(
        tunnel_routes,
        vec![
            net("0.0.0.0", 1),
            net("128.0.0.0", 1),
            net("::", 1),
            net("8000::", 1)
        ]
    );
    assert!(p.steps.iter().any(|s| matches!(s, Step::SetDns { .. })));
    assert!(p
        .steps
        .iter()
        .any(|s| matches!(s, Step::Firewall(FirewallRule::DnsOnlyTo { .. }))));
    // No IPv6 at the exit: captured and refused, never left outside.
    assert!(p.steps.contains(&Step::Firewall(FirewallRule::RefuseIpv6)));
    assert!(p.steps.contains(&Step::Firewall(FirewallRule::TunnelOnly {
        local_network: true
    })));
    assert_eq!(Plan::decode(&p.encode()), Ok(p));
}

#[test]
fn an_exit_with_ipv6_carries_it() {
    let p = plan(&grant(true), &choices(SendThrough::All), &[]).unwrap();
    assert!(!p.steps.contains(&Step::Firewall(FirewallRule::RefuseIpv6)));
}

#[test]
fn an_overlap_is_reported_before_anything_changes() {
    let lan = net("10.77.0.0", 24);
    assert_eq!(
        plan(&grant(false), &choices(SendThrough::All), &[lan]),
        Err(PlanBuildError::Overlap {
            granted: net("10.77.0.0", 16),
            local: lan
        })
    );
    let mut c = choices(SendThrough::All);
    c.accept_overlap = true;
    assert!(plan(&grant(false), &c, &[lan]).is_ok());
}

/// A hostile Wi-Fi may be on public addresses: no local network, of any kind, is ever a route
/// outside the tunnel. The machine's own connected route is what reaches a real one.
#[test]
fn no_local_network_becomes_a_route_outside_the_tunnel() {
    let around = [net(LAN, 24), net("8.8.8.0", 24), net("172.17.0.0", 16)];
    for local_network in [true, false] {
        let mut c = choices(SendThrough::All);
        c.local_network = local_network;
        let p = plan(&grant(true), &c, &around).unwrap();
        assert!(!p.steps.iter().any(|s| matches!(
            s,
            Step::AddRoute {
                via: Via::OriginalGateway,
                ..
            }
        )));
    }
}

#[test]
fn a_local_network_over_the_exits_pool_its_resolver_or_a_chosen_network_is_an_overlap() {
    let overlap = |g: &Grant, through, local| match plan(g, &choices(through), &[local]) {
        Err(PlanBuildError::Overlap { granted, .. }) => Some(granted),
        Ok(_) => None,
        other => panic!("{other:?}"),
    };
    // The same common home range on both sides, though the client's own address is elsewhere.
    let mut home = grant(false);
    home.v4 = Some(("192.168.1.9".parse().unwrap(), 24));
    assert_eq!(
        overlap(&home, SendThrough::All, net(LAN, 24)),
        Some(net(LAN, 24))
    );
    let g = grant(false);
    assert_eq!(
        overlap(&g, SendThrough::All, net("9.9.0.0", 16)),
        Some(net("9.9.9.9", 32))
    );
    let chosen = SendThrough::OnlyNetworks(vec![net("172.20.0.0", 16)]);
    assert_eq!(
        overlap(&g, chosen.clone(), net("172.20.1.0", 24)),
        Some(net("172.20.0.0", 16))
    );
    // A split tunnel sets no resolver, and an ordinary LAN is no overlap.
    assert_eq!(overlap(&g, chosen, net("9.9.0.0", 16)), None);
    assert_eq!(overlap(&g, SendThrough::All, net(LAN, 24)), None);
}

#[test]
fn a_full_tunnel_reserves_its_networks_and_resolvers_and_a_split_one_nothing() {
    let full = plan(&grant(true), &choices(SendThrough::All), &[]).unwrap();
    assert_eq!(
        full.reserved(),
        vec![net("10.77.0.0", 16), net("fd77::", 64), net("9.9.9.9", 32)]
    );
    let only = SendThrough::OnlyNetworks(vec![net("172.20.0.0", 16)]);
    let split = plan(&grant(true), &choices(only), &[]).unwrap();
    assert_eq!(split.reserved(), vec![]);
}

#[test]
fn split_routes_only_what_was_chosen_and_granted() {
    let only = SendThrough::OnlyNetworks(vec![net("172.20.0.0", 16)]);
    let p = plan(&grant(false), &choices(only), &[net(LAN, 24)]).unwrap();
    let routes: Vec<_> = p
        .steps
        .iter()
        .filter(|s| matches!(s, Step::AddRoute { .. }))
        .collect();
    assert_eq!(
        routes,
        vec![&Step::AddRoute {
            net: net("172.20.0.0", 16),
            via: Via::Tunnel
        }]
    );
    assert!(!p
        .steps
        .iter()
        .any(|s| matches!(s, Step::Firewall(FirewallRule::TunnelOnly { .. }))));
    // What was chosen leaves by the tunnel or not at all, whatever becomes of the tunnel.
    assert!(p
        .steps
        .contains(&Step::Firewall(FirewallRule::OnlyByTunnel {
            networks: vec![net("172.20.0.0", 16)]
        })));
    // The system's DNS is left alone, though the grant names resolvers.
    assert!(!p.steps.iter().any(|s| matches!(
        s,
        Step::SetDns { .. } | Step::Firewall(FirewallRule::DnsOnlyTo { .. })
    )));
    assert!(!p.steps.contains(&Step::Firewall(FirewallRule::RefuseIpv6)));

    let mut served = grant(false);
    served.routes = vec![net("172.20.0.0", 16)];
    let wider = SendThrough::OnlyNetworks(vec![net("172.0.0.0", 8)]);
    assert_eq!(
        plan(&served, &choices(wider), &[]),
        Err(PlanBuildError::NotGranted(net("172.0.0.0", 8)))
    );
}

/// An exit that grants less than everything is a tunnel for its networks, chosen or not, and one
/// inside another is said once: a firewall's list may not overlap.
#[test]
fn whatever_the_tunnel_carries_is_kept_in_it() {
    let mut served = grant(true);
    served.routes = vec![
        net("172.20.0.0", 16),
        net("172.20.1.0", 24),
        net("fd99::", 48),
    ];
    let p = plan(&served, &choices(SendThrough::All), &[]).unwrap();
    assert!(p
        .steps
        .contains(&Step::Firewall(FirewallRule::OnlyByTunnel {
            networks: vec![net("172.20.0.0", 16), net("fd99::", 48)]
        })));
    let mut unguarded = p.clone();
    unguarded.steps.retain(|s| !matches!(s, Step::Firewall(_)));
    assert_eq!(
        unguarded.check(),
        Err(crate::PlanError::Unguarded(net("172.20.0.0", 16)))
    );
    let mut half = p;
    for s in &mut half.steps {
        if let Step::Firewall(FirewallRule::OnlyByTunnel { networks }) = s {
            networks.pop();
        }
    }
    assert_eq!(
        half.check(),
        Err(crate::PlanError::Unguarded(net("fd99::", 48)))
    );
}

#[test]
fn a_grant_without_addresses_or_with_another_mtu_is_refused() {
    let mut g = grant(false);
    g.v4 = None;
    assert_eq!(
        plan(&g, &choices(SendThrough::All), &[]),
        Err(PlanBuildError::NoAddress)
    );
    let mut g = grant(false);
    g.mtu = 1500;
    assert!(matches!(
        plan(&g, &choices(SendThrough::All), &[]),
        Err(PlanBuildError::Invalid(_))
    ));
}
