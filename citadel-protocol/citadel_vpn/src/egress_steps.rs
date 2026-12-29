//! What an exit changes on a Linux machine so that its clients' packets leave by the uplink, in
//! order (docs/plans/vpn/07-exit.md §7.1). Pure: whoever takes the steps, a root process or the
//! helper of an agent that has no privilege, keeps each [`Begun`] before the change and undoes
//! them newest first.
//!
//! The table comes first and goes last, so nothing is ever forwarded without it. The routes are a
//! table of their own that only what arrives from the exit's device looks in: the machine's own
//! full tunnel, which the main table sends everything into, never carries a client's packet.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

use crate::forwarding::{Family, ForwardingPlan, Switch, Switched};
use crate::net::IpNet;
use crate::plan::ExitRules;

/// The number of the exit's own routing table, and the place of the rule that leads to it: before
/// the main table and before other VPNs' rules.
pub const EXIT_ROUTES: u32 = 4243;

/// One change, not yet begun.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EgressStep {
    /// The rendered nftables table.
    Table,
    /// The exit's own routing table.
    Routes(Family),
    /// What arrives from the exit's device looks in that table.
    Rule(Family),
    Switch(Switch),
}

/// One change begun, with what undoing it needs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Begun {
    Table,
    Routes(Family),
    Rule { family: Family, tun: String },
    Switch(Switched),
}

/// A route of the exit's own table: `via` a router, or directly on the uplink.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct UplinkRoute {
    pub net: IpNet,
    pub via: Option<IpAddr>,
}

/// The families `rules` serves.
pub fn families(rules: &ExitRules) -> Vec<Family> {
    let v4 = rules.v4_pool.map(|_| Family::V4);
    let v6 = rules.v6_prefix.map(|_| Family::V6);
    v4.into_iter().chain(v6).collect()
}

pub fn egress_steps(rules: &ExitRules, forwarding: &ForwardingPlan) -> Vec<EgressStep> {
    let mut steps = vec![EgressStep::Table];
    for family in families(rules) {
        steps.extend([EgressStep::Routes(family), EgressStep::Rule(family)]);
    }
    steps.extend(forwarding.set.iter().cloned().map(EgressStep::Switch));
    steps
}

/// The routes to copy, from `ip route show dev <uplink>`'s text: the default one, and those
/// directly on the link. The first of a network is the one in use.
pub fn uplink_routes(family: Family, text: &str) -> Vec<UplinkRoute> {
    let mut routes: Vec<UplinkRoute> = Vec::new();
    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        let Some(net) = words.first().and_then(|w| network(family, w)) else {
            continue;
        };
        let via = words.windows(2).find(|w| w[0] == "via");
        let via = match via.map(|w| w[1].parse()) {
            None => None,
            Some(Ok(addr)) => Some(addr),
            Some(Err(_)) => continue, // An IPv4 network behind an IPv6 router.
        };
        let wanted = net.prefix() == 0 || via.is_none();
        if wanted && !routes.iter().any(|r| r.net == net) {
            routes.push(UplinkRoute { net, via });
        }
    }
    routes
}

fn network(family: Family, text: &str) -> Option<IpNet> {
    let all = match family {
        Family::V4 => "0.0.0.0",
        Family::V6 => "::",
    };
    if text == "default" {
        return IpNet::new(all.parse().ok()?, 0).ok();
    }
    match text.split_once('/') {
        Some((addr, prefix)) => IpNet::new(addr.parse().ok()?, prefix.parse().ok()?).ok(),
        None => text.parse().ok().map(IpNet::host),
    }
}

#[cfg(test)]
#[path = "egress_steps_tests.rs"]
mod tests;
