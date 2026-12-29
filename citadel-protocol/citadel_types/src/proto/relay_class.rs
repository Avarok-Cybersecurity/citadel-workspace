//! Whose relay a TURN route crosses (docs/plans/vpn/08-relay-and-paths.md §8.3). The policy names
//! kinds of path, and one TURN rule covers relays of every owner, so the route itself has to say
//! whether its relays are ours: the end that allocated each relay knows its rank and says which
//! side of the line it is on ([`RankedPath::of_turn_relay`]). Nothing else is ours: a third
//! party's relay, a relay its allocator did not speak for, and an older end that says nothing.

use super::RankedPath;
use serde::{Deserialize, Serialize};

/// Which side of the ranking's line one relay is on, as the end that allocated it says.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RelayClass {
    /// Citadel's own hosts, or a server the workspace's admins ranked ahead of them.
    Ours,
    /// Cloudflare's, or anything ranked at or after it.
    ThirdParty,
}

impl RelayClass {
    /// The class of a relay of `priority`, the line [`RankedPath::of_turn_relay`] draws.
    pub const fn of_priority(priority: Option<u8>) -> Self {
        match RankedPath::of_turn_relay(priority) {
            RankedPath::OwnedRelay => RelayClass::Ours,
            _ => RelayClass::ThirdParty,
        }
    }

    /// The class of a route crossing `relays`, each as its allocator said (`None`: it said
    /// nothing): ours only when there is a relay and every one is known to be ours.
    pub fn of_route(relays: impl IntoIterator<Item = Option<RelayClass>>) -> Self {
        let mut any = false;
        for relay in relays {
            any = true;
            if relay != Some(RelayClass::Ours) {
                return RelayClass::ThirdParty;
            }
        }
        match any {
            true => RelayClass::Ours,
            false => RelayClass::ThirdParty,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::RelayClass::{Ours, ThirdParty};
    use super::*;

    #[test]
    fn ours_is_below_the_third_party_line_and_nothing_else() {
        let line = RankedPath::THIRD_PARTY_RELAY_PRIORITY;
        assert_eq!(RelayClass::of_priority(Some(0)), Ours);
        assert_eq!(RelayClass::of_priority(Some(line - 1)), Ours);
        assert_eq!(RelayClass::of_priority(Some(line)), ThirdParty);
        assert_eq!(RelayClass::of_priority(Some(u8::MAX)), ThirdParty);
        assert_eq!(RelayClass::of_priority(None), ThirdParty, "unranked");
    }

    #[test]
    fn a_route_is_ours_only_when_every_relay_on_it_is_known_to_be() {
        assert_eq!(RelayClass::of_route([Some(Ours)]), Ours);
        assert_eq!(RelayClass::of_route([Some(Ours), Some(Ours)]), Ours);
        assert_eq!(RelayClass::of_route([Some(ThirdParty)]), ThirdParty);
        assert_eq!(
            RelayClass::of_route([Some(Ours), Some(ThirdParty)]),
            ThirdParty
        );
        assert_eq!(
            RelayClass::of_route([Some(Ours), None]),
            ThirdParty,
            "unspoken"
        );
        assert_eq!(RelayClass::of_route([None]), ThirdParty, "an older end");
        assert_eq!(RelayClass::of_route([]), ThirdParty, "no relay at all");
    }
}
