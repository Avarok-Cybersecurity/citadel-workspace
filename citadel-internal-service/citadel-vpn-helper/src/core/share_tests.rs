use super::*;
use citadel_vpn::MasqueradePorts;

pub(crate) fn net(text: &str) -> IpNet {
    let (addr, prefix) = text.split_once('/').unwrap();
    IpNet::new(addr.parse().unwrap(), prefix.parse().unwrap()).unwrap()
}

pub(crate) fn on() -> ShareOn {
    ShareOn {
        mtu: VPN_MTU,
        rules: ExitRules {
            v4_pool: Some(net("10.91.7.0/24")),
            v6_prefix: None,
            resolvers: vec!["9.9.9.9".parse().unwrap()],
            block_private_destinations: true,
            block_outgoing_mail: true,
            blocked_ports: vec![],
            new_connections_per_second: 50,
            new_connections_per_second_total: 200,
            tracked_connections: 1000,
            tracked_connections_total: 4000,
            masquerade_ports: MasqueradePorts::Any,
        },
        own: vec![net("203.0.113.7/32")],
    }
}

fn refused(change: impl Fn(&mut ShareOn)) -> Option<ShareFault> {
    let mut on = on();
    change(&mut on);
    vet(&on).err()
}

#[test]
fn each_value_out_of_bounds_is_refused_by_name() {
    assert_eq!(vet(&on()), Ok(net("10.91.7.0/24")));
    for pool in [
        "9.9.9.0/24",
        "10.0.0.0/8",
        "0.0.0.0/0",
        "10.91.7.0/30",
        "100.64.0.0/16",
    ] {
        let pool = Some(net(pool));
        assert_eq!(
            refused(|o| o.rules.v4_pool = pool),
            Some(ShareFault::Pool),
            "{pool:?}"
        );
    }
    assert_eq!(refused(|o| o.rules.v4_pool = None), Some(ShareFault::Pool));
    let six = Some(net("fd00:77::/64"));
    assert_eq!(refused(|o| o.rules.v6_prefix = six), Some(ShareFault::Ipv6));
    for near in [
        "192.168.1.1",
        "127.0.0.1",
        "169.254.169.254",
        "fd00::1",
        "203.0.113.7",
    ] {
        let near = vec![near.parse().unwrap()];
        let r = refused(|o| o.rules.resolvers = near.clone());
        assert_eq!(r, Some(ShareFault::Resolvers), "{near:?}");
    }
    assert_eq!(
        refused(|o| o.rules.resolvers.clear()),
        Some(ShareFault::Resolvers)
    );
    for mtu in [0, 1279, 1501] {
        assert_eq!(refused(|o| o.mtu = mtu), Some(ShareFault::Mtu));
    }
    assert_eq!(
        refused(|o| o.rules.tracked_connections_total = 0),
        Some(ShareFault::Limits)
    );
    assert_eq!(
        refused(|o| o.rules.blocked_ports = vec![1; 33]),
        Some(ShareFault::Ports)
    );
    assert_eq!(
        refused(|o| o.own = vec![net("1.1.1.1/32"); 65]),
        Some(ShareFault::Own)
    );
    assert_eq!(
        refused(|o| o.rules.block_private_destinations = false),
        Some(ShareFault::PrivateDestinations)
    );
}

#[test]
fn a_pool_the_machine_or_its_client_uses_is_taken() {
    let row = |n: &str, dev: &str| Row {
        net: net(n),
        dev: dev.into(),
    };
    let rows = [
        row("0.0.0.0/1", "citvpn0"),
        row("128.0.0.0/1", "wg0"),
        row("198.51.100.0/24", "eth0"),
        row("10.91.7.0/24", EXIT_DEVICE),
        row("10.77.0.0/16", "citvpn0"),
    ];
    let client = ClientHas {
        nets: plan_nets(&crate::test_plan::plan()),
        device: Some("citvpn0".into()),
        another_persons: false,
    };
    let around = surroundings(&rows, &client);
    assert_eq!(around, [net("198.51.100.0/24")]);
    assert!(!taken(&net("10.91.7.0/24"), &around, &client));
    assert!(taken(&net("198.51.0.0/16"), &around, &client));
    let own_address = client.nets[0];
    assert!(taken(&own_address, &around, &client), "{own_address:?}");
}

#[test]
fn a_firewall_that_drops_what_is_forwarded_is_seen() {
    let of = |policy| {
        format!("table ip filter {{\n\tchain FORWARD {{\n\t\ttype filter hook forward priority filter; policy {policy};\n\t}}\n}}")
    };
    assert!(forwarding_forbidden(&of("drop")));
    assert!(!forwarding_forbidden(&of("accept")));
    assert!(!forwarding_forbidden(
        "type filter hook input priority 0; policy drop;"
    ));
}
