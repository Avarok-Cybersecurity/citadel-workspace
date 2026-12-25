//! The firewall state one moment asks for: the Plan's rules in force, the device they allow (none
//! once it is gone, which is the kill switch: nothing may leave but the fixed exceptions) and the
//! agent's carriers. The OS ports render it whole, so every change replaces the table at once.

use std::net::IpAddr;

use citadel_vpn::{local_ranges, FirewallRule, IpNet, Plan, Step};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rules {
    pub rules: Vec<FirewallRule>,
    pub device: Option<String>,
    pub carriers: Vec<IpAddr>,
    /// What only the device may carry, whatever the local network is allowed.
    pub reserved: Vec<IpNet>,
}

impl Rules {
    pub fn has(&self, wanted: impl Fn(&FirewallRule) -> bool) -> bool {
        self.rules.iter().any(wanted)
    }

    pub fn tunnel_only(&self) -> Option<bool> {
        self.rules.iter().find_map(|r| match r {
            FirewallRule::TunnelOnly { local_network } => Some(*local_network),
            _ => None,
        })
    }

    pub fn dns_resolvers(&self) -> Option<&[IpAddr]> {
        self.rules.iter().find_map(|r| match r {
            FirewallRule::DnsOnlyTo { resolvers } => Some(resolvers.as_slice()),
            _ => None,
        })
    }

    pub fn refuses_ipv6(&self) -> bool {
        self.has(|r| matches!(r, FirewallRule::RefuseIpv6))
    }
}

/// `nets` of one family, as text.
pub fn texts(nets: &[IpNet], v4: bool) -> Vec<String> {
    nets.iter()
        .filter(|n| n.addr().is_ipv4() == v4)
        .map(|n| format!("{}/{}", n.addr(), n.prefix()))
        .collect()
}

/// What the local network option lets out beside the tunnel, as text.
pub fn local_texts(v4: bool) -> Vec<String> {
    texts(&local_ranges(), v4)
}

/// The rules of the Plan's first `steps` steps.
pub fn rules_of(plan: &Plan, steps: usize) -> Vec<FirewallRule> {
    plan.steps
        .iter()
        .take(steps)
        .filter_map(|s| match s {
            Step::Firewall(rule) => Some(rule.clone()),
            _ => None,
        })
        .collect()
}
