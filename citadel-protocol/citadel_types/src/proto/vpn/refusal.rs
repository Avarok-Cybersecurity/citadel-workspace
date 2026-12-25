//! Why a client does not send a VPN packet on the path it holds now
//! (docs/plans/vpn/08-relay-and-paths.md §8.3): the workspace's path policy keeps the `Vpn` class
//! off that path. Final for the path: the pipeline stops with it rather than retrying.

use crate::proto::PathKind;
use serde::{Deserialize, Serialize};

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum VpnPathRefusal {
    /// The exit is reached only by `path`, which the policy does not let carry VPN traffic.
    RelayNotAllowed { path: PathKind },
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
}
