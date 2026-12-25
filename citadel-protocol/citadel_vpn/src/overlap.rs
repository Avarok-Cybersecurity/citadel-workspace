//! Where the machine's own networks and what the tunnel carries are the same addresses (06 §6.3):
//! devices there cannot be reached while the tunnel is up. All of them, not the first: a person
//! who answered for one has not answered for another.

use std::net::IpAddr;

use crate::frame::Grant;
use crate::net::IpNet;
use crate::plan_build::{network, routes, ClientChoices, PlanBuildError, V6_PREFIX};

/// One shared part, named by the two networks it is between.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct Overlap {
    pub granted: IpNet,
    pub local: IpNet,
}

/// Every overlap between `local`, the machine's directly attached networks, and what the tunnel
/// of `grant` and `choices` carries: the networks of its own addresses, its resolvers when it
/// takes over the system's DNS, and the networks sent through it when they are not everything.
pub fn overlaps(
    grant: &Grant,
    choices: &ClientChoices,
    local: &[IpNet],
) -> Result<Vec<Overlap>, PlanBuildError> {
    let mut carried = Vec::new();
    if let Some((addr, prefix)) = grant.v4 {
        carried.push(network(IpAddr::V4(addr), prefix)?);
    }
    if let Some(addr) = grant.v6 {
        carried.push(network(IpAddr::V6(addr), V6_PREFIX)?);
    }
    match routes(grant, choices)? {
        (_, true) => carried.extend(grant.resolvers.iter().map(|r| IpNet::host(*r))),
        (chosen, false) => carried.extend(chosen),
    }
    let with = |granted: IpNet| {
        let shared = local.iter().filter(move |l| l.overlaps(&granted));
        shared.map(move |l| Overlap { granted, local: *l })
    };
    Ok(carried.into_iter().flat_map(with).collect())
}

/// The first of the person's own bypass `entries` that shares addresses with a network they chose
/// to send through the VPN, and that network. The two ask for opposite things, and the chosen
/// network wins, so such an entry is refused by name instead of doing nothing.
pub fn against_chosen(entries: &[IpNet], chosen: &[IpNet]) -> Option<(IpNet, IpNet)> {
    entries.iter().find_map(|entry| {
        let network = chosen.iter().find(|c| c.overlaps(entry))?;
        Some((*entry, *network))
    })
}
