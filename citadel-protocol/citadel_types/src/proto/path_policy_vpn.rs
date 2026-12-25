//! Where VPN traffic may ride (docs/plans/vpn/08-relay-and-paths.md §8.3, decision 8), as one
//! pure function of the workspace admin's switch:
//!
//! - A build without the `vpn` feature carries it on no path at all.
//! - Direct and volunteer (`PeerRelay`) paths carry it always.
//! - TURN carries it while the workspace admin allows it, hosted or not; on a hosted server the
//!   `Turn` rule also covers relays no admin chose, so the agent's route gate carries VPN there
//!   only on a route whose every relay ranks as the workspace's own (`RankedPath`).
//! - The server's own relay never carries it, in any build: it drops every VPN-tagged packet
//!   (`ServerRelayVpnDrops`), and no client sends one there.
//!
//! Nothing here opens a path the operator disabled or carries a class the operator denied.

use super::path_policy::{PathClass, PathClasses, PathKind, PathPolicy, PathRule};

/// The paths that are relays the workspace provides.
pub const WORKSPACE_RELAYS: [PathKind; 2] = [PathKind::ServerRelay, PathKind::Turn];

impl PathPolicy {
    /// Whether `rule` of this policy carries VPN traffic with the admin's switch at
    /// `through_relays`, in a build that is `built` with VPN.
    pub fn carries_vpn(&self, rule: &PathRule, through_relays: bool, built: bool) -> bool {
        let allowed = built
            && match rule.kind {
                PathKind::Direct | PathKind::PeerRelay => true,
                PathKind::ServerRelay => false,
                PathKind::Turn => through_relays,
            };
        allowed && rule.enabled && !self.denied().contains(PathClass::Vpn)
    }

    /// This policy with the `Vpn` class on exactly the rules [`Self::carries_vpn`] names: the
    /// policy the server sends its clients and relays by.
    pub fn with_vpn_classes(&self, through_relays: bool, built: bool) -> PathPolicy {
        let rules = self
            .rules()
            .iter()
            .map(|rule| {
                let mut placed = *rule;
                let others: Vec<PathClass> = rule
                    .classes
                    .iter()
                    .filter(|c| *c != PathClass::Vpn)
                    .collect();
                let vpn: &[PathClass] = match self.carries_vpn(rule, through_relays, built) {
                    true => &[PathClass::Vpn],
                    false => &[],
                };
                placed.classes = PathClasses::of(&others).union(PathClasses::of(vpn));
                placed
            })
            .collect();
        PathPolicy::new(rules, self.denied())
            .expect("only the optional Vpn class moved, onto enabled paths that do not deny it")
    }
}

#[cfg(test)]
#[path = "path_policy_vpn_tests.rs"]
mod tests;
