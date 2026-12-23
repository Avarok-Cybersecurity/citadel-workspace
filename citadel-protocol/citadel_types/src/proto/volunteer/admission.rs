//! The volunteer's decision on one tunnel request (VOLUNTEER-RELAY.md §1.4, §2.3 step 3). Pure:
//! everything the decision depends on is passed in. Whatever the reason for a refusal, the
//! requester is told the same thing after the same kind of delay ([`WireAnswer`]), so a request
//! cannot reveal whether the volunteer knows the target.

use std::time::Duration;

use super::{RequestLimiter, VolunteerRelayConfig};
use crate::proto::{PathClass, PathClasses};

/// What the volunteer holds towards one end of a requested tunnel.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum LegState {
    /// A registered peer with a live direct route: the only leg a tunnel may use (V10, S6).
    Direct,
    /// A registered peer reached only through a relay.
    NotDirect,
    /// Not a registered peer.
    NotMyPeer,
}

/// One tunnel request, with what the volunteer knows about it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TunnelAsk {
    pub requester: u64,
    pub target: u64,
    pub classes: PathClasses,
    pub requester_leg: LegState,
    pub target_leg: LegState,
    /// Both ends fall within the volunteer's scope.
    pub in_scope: bool,
    /// Requester, volunteer and target are all at or above `PEER_RELAY_SINCE`.
    pub all_at_version: bool,
    /// A request for the same (requester, target) is still being answered.
    pub outstanding_for_pair: bool,
}

/// Why a request was refused. Local only: the volunteer's own events show it; the requester
/// never sees it.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum VolunteerRefusal {
    Disabled,
    RateLimited,
    Outstanding,
    BelowVersion,
    NotMyPeer,
    NoDirectLeg,
    OutOfScope,
    ClassesNotOffered,
    AtTunnelCap,
    /// The requester or the target already holds as many tunnels as any one peer may.
    AtPeerTunnelCap,
}

/// The tunnels the volunteer has open: in all, and those the requester and the target are ends of.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct OpenTunnels {
    pub total: usize,
    pub requester: usize,
    pub target: usize,
}

/// The decision.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Admission {
    /// Offer the tunnel to the target, for these classes.
    Admit {
        classes: PathClasses,
    },
    Refuse(VolunteerRefusal),
}

/// What the requester is told: one answer for every refusal.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum WireAnswer {
    /// Ask the target; the requester hears `TunnelReady` only if the target accepts.
    Proceed,
    /// Sent after [`WireAnswer::delay`], whatever the reason, and also when the target declines.
    Unavailable,
}

impl WireAnswer {
    pub const MIN_DELAY: Duration = Duration::from_millis(300);
    pub const MAX_DELAY: Duration = Duration::from_millis(900);

    pub fn of(admission: &Admission) -> Self {
        match admission {
            Admission::Admit { .. } => WireAnswer::Proceed,
            Admission::Refuse(_) => WireAnswer::Unavailable,
        }
    }

    /// How long to wait before sending `Unavailable`: uniform over
    /// [`Self::MIN_DELAY`]..=[`Self::MAX_DELAY`] for uniform `entropy`.
    pub fn delay(entropy: u32) -> Duration {
        let span = (Self::MAX_DELAY - Self::MIN_DELAY).as_millis() as u64 + 1;
        Self::MIN_DELAY + Duration::from_millis(entropy as u64 % span)
    }
}

/// The volunteer's decision on `ask` at `now`, with `open` tunnels already open. Counts the
/// request against the requester's limit before anything else is checked, so every request
/// costs the same whether or not the volunteer knows the target.
pub fn admit(
    cfg: &VolunteerRelayConfig,
    open: OpenTunnels,
    ask: &TunnelAsk,
    limiter: &mut RequestLimiter,
    now: Duration,
) -> Admission {
    use VolunteerRefusal::*;
    if !cfg.enabled() {
        return Admission::Refuse(Disabled);
    }
    if !limiter.allow(ask.requester, cfg.requests_per_minute(), now) {
        return Admission::Refuse(RateLimited);
    }
    if ask.outstanding_for_pair {
        return Admission::Refuse(Outstanding);
    }
    if !ask.all_at_version {
        return Admission::Refuse(BelowVersion);
    }
    if ask.requester_leg == LegState::NotMyPeer || ask.target_leg == LegState::NotMyPeer {
        return Admission::Refuse(NotMyPeer);
    }
    if ask.requester_leg != LegState::Direct || ask.target_leg != LegState::Direct {
        return Admission::Refuse(NoDirectLeg);
    }
    if !ask.in_scope {
        return Admission::Refuse(OutOfScope);
    }
    let control = PathClasses::of(&[PathClass::Control]);
    let classes = ask.classes.intersection(cfg.classes()).union(control);
    if classes == control {
        return Admission::Refuse(ClassesNotOffered);
    }
    let tunnels = cfg.limits().network.tunnels;
    if open.total >= tunnels.total as usize {
        return Admission::Refuse(AtTunnelCap);
    }
    if open.requester.max(open.target) >= tunnels.per_peer as usize {
        return Admission::Refuse(AtPeerTunnelCap);
    }
    Admission::Admit { classes }
}
