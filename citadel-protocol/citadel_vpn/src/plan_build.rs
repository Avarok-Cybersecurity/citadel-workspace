//! `plan` (docs/plans/vpn/06-client-os.md §6.3, §6.5): from the exit's grant, the person's
//! choices and the machine's own networks, the exact changes to ask the helper for. An overlap
//! between what the tunnel must carry (its own networks, its resolvers, a split tunnel's chosen
//! networks) and a local network is reported before anything changes. The local network itself
//! is never a step: the machine's own connected route reaches it.

use std::net::IpAddr;

use crate::frame::Grant;
use crate::if_addr::IfAddr;
use crate::local_net::widest;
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

/// The prefix of the network a grant's IPv6 address is on (07 §7.3).
const V6_PREFIX: u8 = 64;

fn network(addr: IpAddr, prefix: u8) -> Result<IpNet, PlanBuildError> {
    IfAddr::new(addr, prefix)
        .map(|a| a.network())
        .map_err(|_| PlanBuildError::NoAddress)
}

/// What only the tunnel may carry against the machine's own networks: devices in a shared part
/// are unreachable while the tunnel is up.
fn no_overlap(carried: &[IpNet], local: &[IpNet]) -> Result<(), PlanBuildError> {
    for granted in carried {
        if let Some(l) = local.iter().find(|l| l.overlaps(granted)) {
            return Err(PlanBuildError::Overlap {
                granted: *granted,
                local: *l,
            });
        }
    }
    Ok(())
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
    let mut carried = Vec::new();
    let mut steps = vec![Step::OpenDevice { mtu: grant.mtu }];
    if let Some((addr, prefix)) = grant.v4 {
        carried.push(network(IpAddr::V4(addr), prefix)?);
        steps.push(Step::AddAddress {
            addr: IpAddr::V4(addr),
            prefix,
        });
    }
    if let Some(addr) = grant.v6 {
        carried.push(network(IpAddr::V6(addr), V6_PREFIX)?);
        steps.push(Step::AddAddress {
            addr: IpAddr::V6(addr),
            prefix: V6_PREFIX,
        });
    }
    if carried.is_empty() {
        return Err(PlanBuildError::NoAddress);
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
    match whole {
        true => carried.extend(grant.resolvers.iter().map(|r| IpNet::host(*r))),
        false => carried.extend(&routes),
    }
    if !choices.accept_overlap {
        no_overlap(&carried, local)?;
    }
    let chosen = widest(&routes);
    steps.extend(routes.into_iter().map(|net| Step::AddRoute {
        net,
        via: Via::Tunnel,
    }));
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
    } else {
        steps.push(Step::Firewall(FirewallRule::OnlyByTunnel {
            networks: chosen,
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
