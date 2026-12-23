//! What a session's volunteer relaying did, as its windows are told it. Only this node's own
//! forwarding is told: the tunnels it opened and closed for a pair of its peers.

use citadel_internal_service_types::{VolunteerStopReason, VolunteerTunnelEvent};
use citadel_sdk::prelude::volunteer_relay::{TunnelCloseReason, VolunteerEvent};
use citadel_sdk::prelude::VolunteerReport;

fn reason(reason: TunnelCloseReason) -> VolunteerStopReason {
    match reason {
        TunnelCloseReason::EndpointClosed => VolunteerStopReason::PeerDone,
        TunnelCloseReason::Idle => VolunteerStopReason::Idle,
        TunnelCloseReason::VolunteerStopped | TunnelCloseReason::CapLowered => {
            VolunteerStopReason::YouStopped
        }
        TunnelCloseReason::LegLost => VolunteerStopReason::LinkLost,
        TunnelCloseReason::ProtocolError | TunnelCloseReason::NotAccepted => {
            VolunteerStopReason::Other
        }
    }
}

/// The event to tell for `report`, or `None` for a report about this node as an end.
pub(crate) fn tunnel_event(report: &VolunteerReport) -> Option<VolunteerTunnelEvent> {
    let VolunteerReport::Event(event) = report else {
        return None;
    };
    match event {
        VolunteerEvent::TunnelOpened { a, c, .. } => Some(VolunteerTunnelEvent::Started {
            between: [a.peer, c.peer],
        }),
        VolunteerEvent::TunnelClosed(closed) => Some(VolunteerTunnelEvent::Stopped {
            between: closed.between,
            reason: reason(closed.reason),
            bytes: closed.bytes_a_to_c.saturating_add(closed.bytes_c_to_a),
            seconds: u32::try_from(closed.duration.as_secs()).unwrap_or(u32::MAX),
        }),
        VolunteerEvent::Refused { .. } => None,
    }
}

#[cfg(test)]
#[path = "events_tests.rs"]
mod tests;
