//! The rules every [`Plan`] is checked against, by the agent before sending and by the helper
//! before applying (06 §6.1). A Plan that breaks one is refused whole.

use std::net::IpAddr;

use crate::net::IpNet;
use crate::plan::*;
use crate::VPN_MTU;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PlanError {
    Decode(String),
    Version(u16),
    TooManySteps(usize),
    /// The first step must open the device, and no other step may.
    DeviceStep,
    Mtu(u16),
    /// A tunnel address must be private (v4) or unique-local (v6).
    PublicAddress(IpAddr),
    BadPrefix(IpAddr, u8),
    TooManyRoutes(usize),
    Resolvers(usize),
    DnsTwice,
    /// A DNS rule must allow exactly the resolvers the Plan sets.
    DnsRuleMismatch,
    /// A step this Plan's role may not take.
    WrongRole,
    TooManyBlockedPorts(usize),
}

fn tunnel_ranges() -> [IpNet; 5] {
    let n = |a: &str, p| IpNet::new(a.parse().expect("literal"), p).expect("literal");
    [
        n("10.0.0.0", 8),
        n("172.16.0.0", 12),
        n("192.168.0.0", 16),
        n("100.64.0.0", 10),
        n("fc00::", 7),
    ]
}

fn resolvers_ok(resolvers: &[IpAddr]) -> Result<(), PlanError> {
    match resolvers.len() {
        1..=MAX_RESOLVERS => Ok(()),
        n => Err(PlanError::Resolvers(n)),
    }
}

impl Plan {
    pub fn check(&self) -> Result<(), PlanError> {
        if self.version != PLAN_VERSION {
            return Err(PlanError::Version(self.version));
        }
        if self.steps.len() > MAX_STEPS {
            return Err(PlanError::TooManySteps(self.steps.len()));
        }
        match self.steps.first() {
            Some(Step::OpenDevice { mtu }) if *mtu == VPN_MTU => {}
            Some(Step::OpenDevice { mtu }) => return Err(PlanError::Mtu(*mtu)),
            _ => return Err(PlanError::DeviceStep),
        }
        let ranges = tunnel_ranges();
        let (mut routes, mut dns) = (0usize, None::<&Vec<IpAddr>>);
        for step in &self.steps[1..] {
            match step {
                Step::OpenDevice { .. } => return Err(PlanError::DeviceStep),
                Step::AddAddress { addr, prefix } => {
                    if !ranges.iter().any(|r| r.contains(*addr)) {
                        return Err(PlanError::PublicAddress(*addr));
                    }
                    let most = if addr.is_ipv4() { 32 } else { 128 };
                    if *prefix == 0 || *prefix > most {
                        return Err(PlanError::BadPrefix(*addr, *prefix));
                    }
                }
                Step::AddRoute { .. } => routes += 1,
                Step::SetDns { resolvers } => {
                    resolvers_ok(resolvers)?;
                    if dns.replace(resolvers).is_some() {
                        return Err(PlanError::DnsTwice);
                    }
                }
                Step::Firewall(rule) => self.check_rule(rule, dns)?,
                Step::ExitEgress(rules) => {
                    if self.role != PlanRole::Exit {
                        return Err(PlanError::WrongRole);
                    }
                    resolvers_ok(&rules.resolvers)?;
                    if rules.blocked_ports.len() > MAX_BLOCKED_PORTS {
                        return Err(PlanError::TooManyBlockedPorts(rules.blocked_ports.len()));
                    }
                }
            }
        }
        match routes > MAX_ROUTES {
            true => Err(PlanError::TooManyRoutes(routes)),
            false => Ok(()),
        }
    }

    fn check_rule(&self, rule: &FirewallRule, dns: Option<&Vec<IpAddr>>) -> Result<(), PlanError> {
        match rule {
            FirewallRule::TunnelOnly { .. } | FirewallRule::RefuseIpv6
                if self.role != PlanRole::Client =>
            {
                Err(PlanError::WrongRole)
            }
            FirewallRule::DnsOnlyTo { resolvers } if dns != Some(resolvers) => {
                Err(PlanError::DnsRuleMismatch)
            }
            _ => Ok(()),
        }
    }
}
