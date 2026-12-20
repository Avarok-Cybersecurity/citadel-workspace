//! The volunteer's settings and an endpoint's consent to being relayed (VOLUNTEER-RELAY.md §1.3,
//! §3.1). Off unless set: there is no `Default`, and [`VolunteerRelayConfig::DISABLED`] is the
//! explicit "no" (PCND).

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::proto::{PathClass, PathClasses};

/// Whose traffic a volunteer forwards, and which volunteers an endpoint accepts. Never across
/// workspaces (owner decision V2).
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RelayScope {
    /// Both ends are members of the workspace the volunteer belongs to.
    SameWorkspace,
    /// Both ends are members of this node's subtree (messaging trust's NodeLevelTrusted).
    TrustedNode(String),
}

/// An account's consent to its traffic being forwarded by a volunteer. `Never` becomes a refusal
/// of `PathKind::PeerRelay` in the account's path offer, so the server never permits it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum PeerRelayUse {
    Never,
    Volunteers(RelayScope),
}

/// What a node forwards for others when it volunteers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "UncheckedVolunteerRelayConfig")]
pub struct VolunteerRelayConfig {
    enabled: bool,
    max_tunnels: u16,
    max_total_kbps: u32,
    max_tunnel_kbps: u32,
    classes: PathClasses,
    scope: RelayScope,
    idle_timeout: Duration,
    requests_per_minute: u16,
}

/// Why a [`VolunteerRelayConfig`] was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VolunteerConfigError {
    TunnelsOutOfRange(u16),
    NoBandwidth,
    TunnelAboveTotal {
        tunnel_kbps: u32,
        total_kbps: u32,
    },
    NoControl,
    IdleTimeoutOutOfRange(Duration),
    NoRequests,
    /// A disabled config that is not exactly [`VolunteerRelayConfig::DISABLED`].
    DisabledWithCaps,
}

/// The serde form, checked on the way in so a config read from the wire or disk holds the same
/// bounds as one built with [`VolunteerRelayConfig::new`].
#[derive(Deserialize)]
struct UncheckedVolunteerRelayConfig {
    enabled: bool,
    max_tunnels: u16,
    max_total_kbps: u32,
    max_tunnel_kbps: u32,
    classes: PathClasses,
    scope: RelayScope,
    idle_timeout: Duration,
    requests_per_minute: u16,
}

impl TryFrom<UncheckedVolunteerRelayConfig> for VolunteerRelayConfig {
    type Error = VolunteerConfigError;

    fn try_from(u: UncheckedVolunteerRelayConfig) -> Result<Self, Self::Error> {
        let checked = match u.enabled {
            true => Self::new(
                u.max_tunnels,
                u.max_total_kbps,
                u.max_tunnel_kbps,
                u.classes,
                u.scope,
                u.idle_timeout,
                u.requests_per_minute,
            )?,
            false => Self {
                enabled: false,
                max_tunnels: u.max_tunnels,
                max_total_kbps: u.max_total_kbps,
                max_tunnel_kbps: u.max_tunnel_kbps,
                classes: u.classes,
                scope: u.scope,
                idle_timeout: u.idle_timeout,
                requests_per_minute: u.requests_per_minute,
            },
        };
        match checked.enabled || checked == Self::DISABLED {
            true => Ok(checked),
            false => Err(VolunteerConfigError::DisabledWithCaps),
        }
    }
}

impl std::fmt::Display for VolunteerConfigError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "invalid volunteer relay config: {self:?}")
    }
}

impl VolunteerRelayConfig {
    pub const MAX_TUNNELS: u16 = 16;
    pub const MIN_IDLE_TIMEOUT: Duration = Duration::from_secs(10);
    pub const MAX_IDLE_TIMEOUT: Duration = Duration::from_secs(300);

    /// Volunteering off: no adverts, and every request is answered `Unavailable`.
    pub const DISABLED: Self = Self {
        enabled: false,
        max_tunnels: 0,
        max_total_kbps: 0,
        max_tunnel_kbps: 0,
        classes: PathClasses::NONE,
        scope: RelayScope::SameWorkspace,
        idle_timeout: Self::MIN_IDLE_TIMEOUT,
        requests_per_minute: 0,
    };

    /// The owner's caps (decisions V12, 10): 4 tunnels, 5 Mbit/s in all and 2 Mbit/s a tunnel,
    /// control, messages and files (calls are opt-in, V4), same workspace, a 60 s idle timeout and
    /// 4 requests a minute from any one requester. No metered-network or battery limit.
    pub const CONSERVATIVE: Self = Self {
        enabled: true,
        max_tunnels: 4,
        max_total_kbps: 5_000,
        max_tunnel_kbps: 2_000,
        classes: PathClasses::of(&[PathClass::Control, PathClass::Msg, PathClass::File]),
        scope: RelayScope::SameWorkspace,
        idle_timeout: Duration::from_secs(60),
        requests_per_minute: 4,
    };

    /// An enabled volunteer with these caps, each checked. Control traffic must be carried: a
    /// tunnel that cannot carry its own probes is never promoted.
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        max_tunnels: u16,
        max_total_kbps: u32,
        max_tunnel_kbps: u32,
        classes: PathClasses,
        scope: RelayScope,
        idle_timeout: Duration,
        requests_per_minute: u16,
    ) -> Result<Self, VolunteerConfigError> {
        if max_tunnels == 0 || max_tunnels > Self::MAX_TUNNELS {
            return Err(VolunteerConfigError::TunnelsOutOfRange(max_tunnels));
        }
        if max_total_kbps == 0 || max_tunnel_kbps == 0 {
            return Err(VolunteerConfigError::NoBandwidth);
        }
        if max_tunnel_kbps > max_total_kbps {
            return Err(VolunteerConfigError::TunnelAboveTotal {
                tunnel_kbps: max_tunnel_kbps,
                total_kbps: max_total_kbps,
            });
        }
        if !classes.contains(PathClass::Control) {
            return Err(VolunteerConfigError::NoControl);
        }
        if !(Self::MIN_IDLE_TIMEOUT..=Self::MAX_IDLE_TIMEOUT).contains(&idle_timeout) {
            return Err(VolunteerConfigError::IdleTimeoutOutOfRange(idle_timeout));
        }
        if requests_per_minute == 0 {
            return Err(VolunteerConfigError::NoRequests);
        }
        Ok(Self {
            enabled: true,
            max_tunnels,
            max_total_kbps,
            max_tunnel_kbps,
            classes,
            scope,
            idle_timeout,
            requests_per_minute,
        })
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }
    pub fn max_tunnels(&self) -> u16 {
        self.max_tunnels
    }
    pub fn max_total_kbps(&self) -> u32 {
        self.max_total_kbps
    }
    pub fn max_tunnel_kbps(&self) -> u32 {
        self.max_tunnel_kbps
    }
    pub fn classes(&self) -> PathClasses {
        self.classes
    }
    pub fn scope(&self) -> &RelayScope {
        &self.scope
    }
    pub fn idle_timeout(&self) -> Duration {
        self.idle_timeout
    }
    pub fn requests_per_minute(&self) -> u16 {
        self.requests_per_minute
    }
}
