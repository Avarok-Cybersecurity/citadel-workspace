//! The firewall state one moment asks for: the Plan's rules in force, the device they allow (none
//! once it is gone, which is the kill switch: nothing may leave but the fixed exceptions) and the
//! agent's carriers. The OS ports render it whole, so every change replaces the table at once.

use std::net::IpAddr;

use citadel_vpn::{FirewallRule, Plan, Step};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rules {
    pub rules: Vec<FirewallRule>,
    pub device: Option<String>,
    pub carriers: Vec<IpAddr>,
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
