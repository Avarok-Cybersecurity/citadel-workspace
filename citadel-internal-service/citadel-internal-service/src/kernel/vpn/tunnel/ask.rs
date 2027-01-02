//! What a window asks of a tunnel and what it is told, and how a pipeline's end reads to the
//! decisions.

use citadel_internal_service_types::vpn::{VpnLive, VpnState, VpnStopReason};
use citadel_sdk::vpn::citadel_vpn::Kept;
use citadel_sdk::vpn::Ended;
use std::net::IpAddr;

use super::core::{Asked, Ending, Event, KeyDoubt};

/// What a window asks of the tunnel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Ask {
    TurnOn {
        server: u64,
    },
    /// The settings changed: the tunnel is made again as they ask.
    Change {
        server: u64,
        asked: Asked,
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
    ServerKey {
        doubt: KeyDoubt,
    },
    /// The person whose server it goes through, or what they offer, is agreed to no longer.
    NotAgreed {
        why: VpnStopReason,
    },
}

impl Ask {
    /// What it is to the tunnel, asked at `now_ms`.
    pub(crate) fn event(self, now_ms: u64) -> Event {
        match self {
            Self::TurnOn { server } => Event::TurnOn { server },
            Self::Change { server, asked } => Event::Change { server, asked },
            Self::TurnOff => Event::TurnOff,
            Self::Pause { seconds } => Event::Pause { seconds, now_ms },
            Self::Resume => Event::Resume,
            Self::Continue => Event::Continue,
            Self::SessionAway => Event::SessionAway,
            Self::SessionBack => Event::SessionBack,
            Self::ServerKey { doubt } => Event::ServerKey { doubt },
            Self::NotAgreed { why } => Event::Ended(Ending::Unusable(why)),
        }
    }
}

/// What the page is told of the tunnel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TunnelStatus {
    pub(crate) state: VpnState,
    pub(crate) server: Option<u64>,
    pub(crate) resolvers: Vec<IpAddr>,
    /// The path it takes and what crosses it, while it is connected.
    pub(crate) live: Option<VpnLive>,
    /// Whether the kill switch blocks, as the helper last confirmed; `None` when it never did.
    pub(crate) blocking: Option<bool>,
    /// What the server keeps of this account, while it is connected.
    pub(crate) kept: Option<Kept>,
}

pub(crate) fn ending(ended: Ended) -> Ending {
    match ended {
        Ended::Refused(reason) => Ending::Refused(reason),
        Ended::Closed(reason) => Ending::Closed(reason),
        Ended::GrantChanged(grant) => Ending::GrantChanged(grant),
        Ended::PathTooNarrow { .. } => Ending::PathTooNarrow,
        Ended::PathRefused(refusal) => Ending::PathRefused(refusal),
        Ended::KeepsMore(_) => Ending::Unusable(VpnStopReason::KeepsMoreRecords),
        Ended::Silent => Ending::Lost,
        Ended::OsEnded | Ended::CitadelEnded | Ended::ServeEnded | Ended::Io(_) => Ending::Lost,
    }
}
