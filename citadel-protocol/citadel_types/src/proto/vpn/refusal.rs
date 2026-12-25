//! Why a client does not send a VPN packet on the path it holds now
//! (docs/plans/vpn/08-relay-and-paths.md §8.3): the workspace's path policy keeps the `Vpn` class
//! off that path, or the route's relay may not carry it. Final for the path: the pipeline stops
//! with it rather than retrying; only a route that is made again on our relay clears the second.

use crate::proto::PathKind;
use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum VpnPathRefusal {
    /// The exit is reached only by `path`, which the policy does not let carry VPN traffic: the
    /// rule is closed (the admin's switch is off).
    RelayNotAllowed { path: PathKind },
    /// The policy lets `path` carry VPN traffic, but the route's relay may not: a third party's,
    /// one its allocator did not speak for, or one an older end allocated.
    RelayNotOurs { path: PathKind },
    /// The policy lets `path` carry VPN traffic, but the volunteer forwarding the route does not
    /// relay it: it says it does not, has said nothing, or it or an end is older than the
    /// release whose tunnels carry VPN frames on their own channel.
    VolunteerNotRelaying { path: PathKind },
}

impl std::fmt::Display for VpnPathRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::RelayNotAllowed {
                path: PathKind::Direct,
            } => f.write_str("the workspace does not send VPN traffic even on a direct path"),
            Self::RelayNotAllowed { .. } => f.write_str(
                "only a relay reaches this server, and the workspace does not send VPN through relays",
            ),
            Self::RelayNotOurs { .. } => f.write_str(
                "only a relay reaches this server, and this connection's relay may not carry VPN traffic",
            ),
            Self::VolunteerNotRelaying { .. } => f.write_str(
                "only a volunteer's relay reaches this server, and that volunteer does not relay VPN traffic",
            ),
        }
    }
}

impl std::error::Error for VpnPathRefusal {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_relay_refusal_says_only_a_relay_reaches_the_server() {
        for path in [PathKind::Turn, PathKind::ServerRelay, PathKind::PeerRelay] {
            let said = VpnPathRefusal::RelayNotAllowed { path }.to_string();
            assert!(
                said.starts_with("only a relay reaches this server"),
                "{path:?}: {said}"
            );
        }
        let direct = VpnPathRefusal::RelayNotAllowed {
            path: PathKind::Direct,
        };
        assert!(!direct.to_string().contains("relay"));
    }

    #[test]
    fn a_relay_that_is_not_ours_is_told_apart_from_a_closed_rule() {
        let path = PathKind::Turn;
        let closed = VpnPathRefusal::RelayNotAllowed { path }.to_string();
        let not_ours = VpnPathRefusal::RelayNotOurs { path }.to_string();
        assert_ne!(closed, not_ours);
        assert!(not_ours.contains("this connection's relay may not carry"));
    }
}
