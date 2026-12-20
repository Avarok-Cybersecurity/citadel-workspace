//! The volunteer's settings and an endpoint's consent to being relayed (VOLUNTEER-RELAY.md §1.3,
//! §3.1). Off unless set: there is no `Default`, and [`VolunteerRelayConfig::DISABLED`] is the
//! explicit "no" (PCND).

use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::limits::{VolunteerLimits, VolunteerLimitsError};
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
    limits: VolunteerLimits,
    classes: PathClasses,
    scope: RelayScope,
    idle_timeout: Duration,
    requests_per_minute: u16,
}

/// Why a [`VolunteerRelayConfig`] was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VolunteerConfigError {
    Limits(VolunteerLimitsError),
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
    limits: VolunteerLimits,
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
                u.limits,
                u.classes,
                u.scope,
                u.idle_timeout,
                u.requests_per_minute,
            )?,
            false => Self {
                enabled: false,
                limits: u.limits,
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
        match self {
            Self::Limits(why) => write!(f, "invalid volunteer limits: {why}"),
            other => write!(f, "invalid volunteer relay config: {other:?}"),
        }
    }
}

impl VolunteerRelayConfig {
    pub const MIN_IDLE_TIMEOUT: Duration = Duration::from_secs(10);
    pub const MAX_IDLE_TIMEOUT: Duration = Duration::from_secs(300);

    /// Volunteering off: no adverts, and every request is answered `Unavailable`.
    pub const DISABLED: Self = Self {
        enabled: false,
        limits: VolunteerLimits::NONE,
        classes: PathClasses::NONE,
        scope: RelayScope::SameWorkspace,
        idle_timeout: Self::MIN_IDLE_TIMEOUT,
        requests_per_minute: 0,
    };

    /// The owner's defaults (decisions V12, 10): [`VolunteerLimits::DEFAULTS`], control, messages
    /// and files (calls are opt-in, V4), same workspace, a 60 s idle timeout and 4 requests a
    /// minute from any one requester. No metered-network or battery limit.
    pub const CONSERVATIVE: Self = Self {
        enabled: true,
        limits: VolunteerLimits::DEFAULTS,
        classes: PathClasses::of(&[PathClass::Control, PathClass::Msg, PathClass::File]),
        scope: RelayScope::SameWorkspace,
        idle_timeout: Duration::from_secs(60),
        requests_per_minute: 4,
    };

    /// An enabled volunteer with these limits, each checked. Control traffic must be carried: a
    /// tunnel that cannot carry its own probes is never promoted.
    pub fn new(
        limits: VolunteerLimits,
        classes: PathClasses,
        scope: RelayScope,
        idle_timeout: Duration,
        requests_per_minute: u16,
    ) -> Result<Self, VolunteerConfigError> {
        limits.check().map_err(VolunteerConfigError::Limits)?;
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
            limits,
            classes,
            scope,
            idle_timeout,
            requests_per_minute,
        })
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }
    pub fn limits(&self) -> &VolunteerLimits {
        &self.limits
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
