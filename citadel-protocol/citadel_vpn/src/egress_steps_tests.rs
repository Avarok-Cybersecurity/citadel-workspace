use super::*;
use crate::forwarding::{forwarding_plan, Sysctl, V6Probe};
use crate::ruleset::tests::rules;

fn route(net: &str, prefix: u8, via: Option<&str>) -> UplinkRoute {
    UplinkRoute {
        net: IpNet::new(net.parse().unwrap(), prefix).unwrap(),
        via: via.map(|v| v.parse().unwrap()),
    }
}

#[test]
fn the_table_is_first_and_forwarding_last() {
    let mut rules = rules();
    rules.v6_prefix = None;
    let v6 = V6Probe {
        force_forwarding: false,
        all_forwarding: false,
    };
    let plan = forwarding_plan(&rules, "citun0", "eth0", v6, true).unwrap();
    let steps = egress_steps(&rules, &plan);
    let (v4, set) = (Family::V4, |s: &Switch| EgressStep::Switch(s.clone()));
    assert_eq!(steps[0], EgressStep::Table);
    assert_eq!(steps[1..3], [EgressStep::Routes(v4), EgressStep::Rule(v4)]);
    assert_eq!(steps[3..], plan.set.iter().map(set).collect::<Vec<_>>());
    let strict = Sysctl::ReversePathV4 {
        device: "eth0".into(),
    };
    assert_eq!((&plan.set[2].sysctl, plan.set[2].value), (&strict, 2));
}

#[test]
fn a_switch_somebody_wrote_since_is_theirs() {
    let switched = Switched {
        switch: Switch {
            sysctl: Sysctl::AllForwardingV4,
            value: 1,
        },
        before: 0,
        host_before: Some(0),
    };
    assert_eq!(switched.put_back(1, Some(0)), Some(0));
    assert_eq!(switched.put_back(0, Some(0)), None);
    assert_eq!(switched.put_back(1, Some(1)), None, "all of them were set");
}

#[test]
fn the_uplinks_default_and_its_link_are_copied_and_other_routers_routes_are_not() {
    let text = "default via 192.168.1.1 proto dhcp src 192.168.1.7 metric 100\n\
                default via 192.168.1.2 metric 600\n\
                10.8.0.0/16 via 192.168.1.9\n\
                192.168.1.0/24 proto kernel scope link src 192.168.1.7 metric 100\n\
                192.168.1.1 scope link\n\
                unreachable stuff\n";
    assert_eq!(
        uplink_routes(Family::V4, text),
        [
            route("0.0.0.0", 0, Some("192.168.1.1")),
            route("192.168.1.0", 24, None),
            route("192.168.1.1", 32, None),
        ]
    );
    assert_eq!(
        uplink_routes(
            Family::V6,
            "default via fe80::1 proto ra metric 100 pref medium\n"
        ),
        [route("::", 0, Some("fe80::1"))]
    );
}
