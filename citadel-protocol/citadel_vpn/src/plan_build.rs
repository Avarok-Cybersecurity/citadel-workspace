//! `plan` (docs/plans/vpn/06-client-os.md §6.3, §6.5): from the exit's grant, the person's
//! choices and the machine's own networks, the exact changes to ask the helper for. An overlap
//! between the granted addresses and a local network is reported before anything changes.

use std::net::IpAddr;

use crate::frame::Grant;
use crate::net::IpNet;
use crate::plan::*;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SendThrough {
    All,
    OnlyNetworks(Vec<IpNet>),
}

/// The person's choices, each explicit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClientChoices {
    pub send_through: SendThrough,
    pub local_network: bool,
    pub on_agent_gone: OnAgentGone,
    /// The person chose "Continue" on the overlap notice.
    pub accept_overlap: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PlanBuildError {
    /// "{server}'s addresses overlap with your local network."
    Overlap {
        granted: IpNet,
        local: IpNet,
    },
    /// A chosen network the server did not grant a route to.
    NotGranted(IpNet),
    /// The grant gave no address at all.
    NoAddress,
    Invalid(crate::PlanError),
}

fn net(addr: &str, prefix: u8) -> IpNet {
    IpNet::new(addr.parse().expect("literal"), prefix).expect("literal")
}

fn is_default(n: &IpNet) -> bool {
    n.prefix() == 0
}

/// The client's Plan. `local` is the machine's directly attached networks.
pub fn plan(
    grant: &Grant,
    choices: &ClientChoices,
    local: &[IpNet],
) -> Result<Plan, PlanBuildError> {
    let mut granted_nets = Vec::new();
    let mut steps = vec![Step::OpenDevice { mtu: grant.mtu }];
    if let Some((addr, prefix)) = grant.v4 {
        let pool = IpNet::new(IpAddr::V4(addr), 32).map_err(|_| PlanBuildError::NoAddress)?;
        granted_nets.push(pool);
        steps.push(Step::AddAddress {
            addr: IpAddr::V4(addr),
            prefix,
        });
    }
    if let Some(addr) = grant.v6 {
        granted_nets
            .push(IpNet::new(IpAddr::V6(addr), 128).map_err(|_| PlanBuildError::NoAddress)?);
        steps.push(Step::AddAddress {
            addr: IpAddr::V6(addr),
            prefix: 64,
        });
    }
    if granted_nets.is_empty() {
        return Err(PlanBuildError::NoAddress);
    }
    if !choices.accept_overlap {
        for granted in &granted_nets {
            if let Some(l) = local.iter().find(|l| l.overlaps(granted)) {
                return Err(PlanBuildError::Overlap {
                    granted: *granted,
                    local: *l,
                });
            }
        }
    }
    let full = grant.routes.iter().any(is_default);
    let routes: Vec<IpNet> = match &choices.send_through {
        SendThrough::All if full => {
            let mut halves = Vec::new();
            if grant.v4.is_some() {
                halves.extend([net("0.0.0.0", 1), net("128.0.0.0", 1)]);
            }
            halves.extend([net("::", 1), net("8000::", 1)]);
            halves
        }
        SendThrough::All => grant.routes.clone(),
        SendThrough::OnlyNetworks(nets) => {
            for n in nets {
                let covered = grant
                    .routes
                    .iter()
                    .any(|g| g.contains(n.addr()) && g.prefix() <= n.prefix());
                if !covered {
                    return Err(PlanBuildError::NotGranted(*n));
                }
            }
            nets.clone()
        }
    };
    let whole = matches!(choices.send_through, SendThrough::All) && full;
    steps.extend(routes.into_iter().map(|net| Step::AddRoute {
        net,
        via: Via::Tunnel,
    }));
    if whole && choices.local_network {
        steps.extend(local.iter().map(|net| Step::AddRoute {
            net: *net,
            via: Via::OriginalGateway,
        }));
    }
    // A split tunnel never takes over the system's DNS: its lookups would go to the exit's
    // resolver over a route the tunnel does not carry, and the host's own would be blocked.
    if whole && !grant.resolvers.is_empty() {
        steps.push(Step::SetDns {
            resolvers: grant.resolvers.clone(),
        });
        steps.push(Step::Firewall(FirewallRule::DnsOnlyTo {
            resolvers: grant.resolvers.clone(),
        }));
    }
    if whole {
        if grant.v6.is_none() {
            steps.push(Step::Firewall(FirewallRule::RefuseIpv6));
        }
        steps.push(Step::Firewall(FirewallRule::TunnelOnly {
            local_network: choices.local_network,
        }));
    }
    let plan = Plan {
        version: PLAN_VERSION,
        role: PlanRole::Client,
        on_agent_gone: choices.on_agent_gone,
        steps,
    };
    plan.check().map_err(PlanBuildError::Invalid)?;
    Ok(plan)
}
