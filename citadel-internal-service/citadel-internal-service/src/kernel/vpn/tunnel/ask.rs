//! What a window asks of a tunnel and what it is told, and how a pipeline's end reads to the
//! decisions.

use citadel_internal_service_types::vpn::VpnState;
use citadel_sdk::vpn::Ended;
use std::net::IpAddr;

use super::core::Ending;

/// What a window asks of the tunnel.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Ask {
    TurnOn { server: u64 },
    TurnOff,
    Pause { seconds: u32 },
    Resume,
    Continue,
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
        Ended::PathRefused(refusal) => Ending::PathRefused(refusal),
        Ended::OsEnded | Ended::CitadelEnded | Ended::ServeEnded | Ended::Io(_) => Ending::Lost,
    }
}
