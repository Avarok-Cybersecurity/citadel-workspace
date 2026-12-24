use crate::frame::Grant;
use crate::net::IpNet;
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
fn a_full_tunnel_adds_the_halves_keeps_the_lan_and_blocks_leaks() {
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
    assert!(p.steps.contains(&Step::AddRoute {
        net: net(LAN, 24),
        via: Via::OriginalGateway
    }));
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
            granted: net("10.77.0.9", 32),
            local: lan
        })
    );
    let mut c = choices(SendThrough::All);
    c.accept_overlap = true;
    assert!(plan(&grant(false), &c, &[lan]).is_ok());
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
