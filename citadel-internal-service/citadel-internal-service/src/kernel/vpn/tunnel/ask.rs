//! What a window asks of a tunnel and what it is told, and how a pipeline's end reads to the
//! decisions.

use citadel_internal_service_types::vpn::{VpnRetryReason, VpnState};
use citadel_sdk::types::proto::vpn::VpnPathRefusal;
use citadel_sdk::vpn::Ended;
use std::net::IpAddr;

use super::core::Ending;

/// What a window asks of the tunnel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Ask {
    TurnOn {
        server: u64,
    },
    TurnOff,
    Pause {
        seconds: u32,
    },
    Resume,
    Continue,
    /// Not a window's: the agent's reconnect, as the session leaves and comes back.
    SessionAway,
    SessionBack,
}

/// What the page is told of the tunnel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TunnelStatus {
    pub(crate) state: VpnState,
    pub(crate) server: Option<u64>,
    pub(crate) resolvers: Vec<IpAddr>,
}

pub(crate) fn ending(ended: Ended) -> Ending {
    match ended {
        Ended::Refused(reason) => Ending::Refused(reason),
        Ended::Closed(reason) => Ending::Closed(reason),
        Ended::GrantChanged(grant) => Ending::GrantChanged(grant),
        Ended::PathTooNarrow { .. } => Ending::PathTooNarrow,
        // The connection makes the route again on a relay that may carry VPN; the shell reopens
        // as soon as it does (`VpnWant::carried`), or at the next wait.
        Ended::PathRefused(VpnPathRefusal::RelayNotOurs { .. }) => {
            Ending::Retry(VpnRetryReason::RelayMayNotCarry)
        }
        Ended::PathRefused(VpnPathRefusal::VolunteerNotRelaying { .. }) => {
            Ending::Retry(VpnRetryReason::VolunteerNotRelaying)
        }
        Ended::PathRefused(refusal @ VpnPathRefusal::RelayNotAllowed { .. }) => {
            Ending::PathRefused(refusal)
        }
        Ended::OsEnded | Ended::CitadelEnded | Ended::ServeEnded | Ended::Io(_) => Ending::Lost,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_sdk::types::proto::PathKind;

    #[test]
    fn relays_that_may_not_carry_now_are_waited_out_and_a_closed_rule_stops() {
        let path = PathKind::Turn;
        let not_ours = ending(Ended::PathRefused(VpnPathRefusal::RelayNotOurs { path }));
        assert!(matches!(
            not_ours,
            Ending::Retry(VpnRetryReason::RelayMayNotCarry)
        ));
        let off = ending(Ended::PathRefused(VpnPathRefusal::VolunteerNotRelaying {
            path,
        }));
        assert!(matches!(
            off,
            Ending::Retry(VpnRetryReason::VolunteerNotRelaying)
        ));
        let closed = ending(Ended::PathRefused(VpnPathRefusal::RelayNotAllowed { path }));
        assert!(matches!(closed, Ending::PathRefused(_)));
    }
}
