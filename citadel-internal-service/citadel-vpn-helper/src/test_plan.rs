//! Plans the tests share: what the pure `plan` transform builds from a real grant.

use citadel_vpn::{ClientChoices, Grant, IpNet, OnAgentGone, Plan, SendThrough};
use citadel_vpn_helper_client::wire::Apply;

pub fn grant(v6: bool) -> Grant {
    let net = |a: &str, p| IpNet::new(a.parse().unwrap(), p).unwrap();
    Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: v6.then(|| "fd00:77::9".parse().unwrap()),
        routes: vec![net("0.0.0.0", 0), net("::", 0)],
        resolvers: vec!["10.77.0.1".parse().unwrap()],
        mtu: citadel_vpn::VPN_MTU,
        round: 0,
        records: citadel_vpn::Records::Counts,
    }
}

/// A full tunnel, dual-stack, the local network allowed, the kill switch on.
pub fn plan() -> Plan {
    plan_with(OnAgentGone::Hold, false)
}

pub fn plan_with(on_agent_gone: OnAgentGone, v6: bool) -> Plan {
    let choices = ClientChoices {
        send_through: SendThrough::All,
        local_network: true,
        on_agent_gone,
        accept_overlap: false,
    };
    let local = [IpNet::new("192.168.1.0".parse().unwrap(), 24).unwrap()];
    citadel_vpn::plan(&grant(v6), &choices, &local).expect("a good grant plans")
}

pub fn apply(plan: Plan) -> Apply {
    Apply {
        plan,
        carriers: vec![
            "203.0.113.7".parse().unwrap(),
            "2001:db8::7".parse().unwrap(),
        ],
        tunnel: 7,
    }
}
