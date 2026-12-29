//! What the helper takes from an agent that lends this computer's line, and what the machine
//! must be like for it. The agent is a program of a person without privilege: every value is
//! judged here, whoever sent it.

use std::net::Ipv4Addr;

use citadel_vpn::ip::{is_internal, is_never_served};
use citadel_vpn::plan::{MAX_BLOCKED_PORTS, MAX_RESOLVERS};
use citadel_vpn::{ExitRules, IpNet, OwnNetworks, Plan, Step, VPN_MTU};
use citadel_vpn_helper_client::share::{ShareFault, ShareOn, MAX_OWN};

use crate::core::route::Row;

/// The exit's device: one per machine, beside the client's.
pub const EXIT_DEVICE: &str = "citlend0";
/// An Ethernet's: more never leaves by an uplink.
const MOST_MTU: u16 = 1500;
/// The address ranges a pool may be in: private ones, so that it takes no address of the
/// internet away from this computer.
const POOLS: [([u8; 4], u8); 3] = [
    ([10, 0, 0, 0], 8),
    ([172, 16, 0, 0], 12),
    ([192, 168, 0, 0], 16),
];

/// What of the machine is the client's: its tunnel's networks, and its device.
#[derive(Clone, Debug, Default)]
pub struct ClientHas {
    pub nets: Vec<IpNet>,
    pub device: Option<String>,
    /// The tunnel or block in force is another person's than the asker's.
    pub another_persons: bool,
}

/// The pool, when every value of `on` may be used.
pub fn vet(on: &ShareOn) -> Result<IpNet, ShareFault> {
    let ExitRules {
        v4_pool,
        v6_prefix,
        resolvers,
        block_private_destinations,
        block_outgoing_mail: _,
        blocked_ports,
        new_connections_per_second,
        new_connections_per_second_total,
        tracked_connections,
        tracked_connections_total,
        masquerade_ports: _, // `ruleset` judges the range.
    } = &on.rules;
    let private = |pool: &IpNet| {
        let within = |(addr, prefix): ([u8; 4], u8)| {
            IpNet::new(Ipv4Addr::from(addr).into(), prefix).is_ok_and(|range| range.covers(pool))
        };
        POOLS.into_iter().any(within)
    };
    let pool = v4_pool.filter(|p| private(p) && (16..=29).contains(&p.prefix()));
    let pool = pool.ok_or(ShareFault::Pool)?;
    if v6_prefix.is_some() {
        return Err(ShareFault::Ipv6);
    }
    // A resolver is let through before what is blocked is.
    let public = |r| !is_internal(r) && !is_never_served(r);
    let own = OwnNetworks::new(&on.own);
    if !(1..=MAX_RESOLVERS).contains(&resolvers.len())
        || !resolvers.iter().all(|r| public(*r) && !own.contains(*r))
    {
        return Err(ShareFault::Resolvers);
    }
    if !(VPN_MTU..=MOST_MTU).contains(&on.mtu) {
        return Err(ShareFault::Mtu);
    }
    let limits = [
        new_connections_per_second,
        new_connections_per_second_total,
        tracked_connections,
        tracked_connections_total,
    ];
    if limits.into_iter().any(|l| *l == 0) {
        return Err(ShareFault::Limits);
    }
    if blocked_ports.len() > MAX_BLOCKED_PORTS {
        return Err(ShareFault::Ports);
    }
    if on.own.len() > MAX_OWN {
        return Err(ShareFault::Own);
    }
    match block_private_destinations {
        true => Ok(pool),
        false => Err(ShareFault::PrivateDestinations),
    }
}

/// The networks this machine is on or has routes to, by any device but the exit's and the
/// client's. A route to half of everything or more is a way out, not a network.
pub fn surroundings(rows: &[Row], client: &ClientHas) -> Vec<IpNet> {
    let others = |r: &&Row| r.dev != EXIT_DEVICE && Some(&r.dev) != client.device.as_ref();
    let rows = rows.iter().filter(others).map(|r| r.net);
    rows.filter(|net| net.prefix() > 1).collect()
}

/// Whether anything of the machine or its client uses addresses of `pool`.
pub fn taken(pool: &IpNet, surroundings: &[IpNet], client: &ClientHas) -> bool {
    let mut nets = surroundings.iter().chain(&client.nets);
    nets.any(|net| net.overlaps(pool))
}

/// The networks a client's Plan uses for itself: its addresses', its resolvers, and those it
/// sends through the tunnel when they are not everything.
pub fn plan_nets(plan: &Plan) -> Vec<IpNet> {
    let one = |step: &Step| match step {
        Step::AddAddress { addr, prefix } => citadel_vpn::IfAddr::new(*addr, *prefix)
            .map(|a| vec![a.network()])
            .unwrap_or_default(),
        Step::SetDns { resolvers } => resolvers.iter().map(|r| IpNet::host(*r)).collect(),
        Step::AddRoute { net, .. } if net.prefix() > 1 => vec![*net],
        _ => Vec::new(),
    };
    plan.steps.iter().flat_map(one).collect()
}

/// Whether a table that is not ours drops whatever is forwarded and not named, as `nft list
/// chains` tells it: no table of ours could let a packet past it.
pub fn forwarding_forbidden(chains: &str) -> bool {
    chains
        .lines()
        .any(|l| l.contains("hook forward") && l.contains("policy drop"))
}

#[cfg(test)]
#[path = "share_tests.rs"]
pub(crate) mod tests;
