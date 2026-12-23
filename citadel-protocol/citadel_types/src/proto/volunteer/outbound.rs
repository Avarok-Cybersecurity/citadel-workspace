//! What the control-plane roles ask their caller to do. The roles are pure; the caller sends,
//! waits and reports.

use std::time::Duration;

use super::{ClosedTunnel, TunnelEnd, TunnelId, VolunteerControl, VolunteerRefusal};

/// A control message to send to a direct peer, now or after `delay`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outbound {
    pub to: u64,
    pub msg: VolunteerControl,
    pub delay: Duration,
}

impl Outbound {
    pub fn now(to: u64, msg: VolunteerControl) -> Self {
        Self {
            to,
            msg,
            delay: Duration::ZERO,
        }
    }
}

/// What the volunteer's own node is told (`NodeResult::Volunteer*`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VolunteerEvent {
    Refused {
        requester: u64,
        reason: VolunteerRefusal,
    },
    TunnelOpened {
        id: TunnelId,
        a: TunnelEnd,
        c: TunnelEnd,
    },
    TunnelClosed(ClosedTunnel),
}

/// One step of a role: messages to send and events to raise.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Step {
    pub out: Vec<Outbound>,
    pub events: Vec<VolunteerEvent>,
}
