use citadel_sdk::prelude::volunteer_relay::{
    AttemptRefusal, ClosedTunnel, ReadyTunnel, TunnelCloseReason, VolunteerEvent,
};
use citadel_sdk::prelude::VolunteerReport;

use super::{VolunteerRelayOutcome, VolunteerRelayReport};

#[test]
fn a_ready_tunnel_names_its_volunteer() {
    let ready = VolunteerReport::Ready(ReadyTunnel {
        target: 5,
        forwarder: 7,
        tid: 1,
        peer_rtt: None,
        mtu: 1200,
    });
    assert_eq!(
        VolunteerRelayReport::of(&ready),
        Some(VolunteerRelayReport {
            target: 5,
            outcome: VolunteerRelayOutcome::Ready { forwarder: 7 },
        })
    );
}

#[test]
fn a_failed_attempt_is_told() {
    assert_eq!(
        VolunteerRelayReport::of(&VolunteerReport::Failed { target: 5 }),
        Some(VolunteerRelayReport {
            target: 5,
            outcome: VolunteerRelayOutcome::Failed,
        })
    );
}

#[test]
fn an_attempt_not_started_says_why_by_the_protocols_name() {
    let refused = VolunteerReport::NotStarted {
        target: 5,
        reason: AttemptRefusal::Limited,
    };
    assert_eq!(
        VolunteerRelayReport::of(&refused),
        Some(VolunteerRelayReport {
            target: 5,
            outcome: VolunteerRelayOutcome::NotStarted {
                reason: "Limited".into(),
            },
        })
    );
}

/// Forwarding for others is reported by its ends, not here.
#[test]
fn this_nodes_own_forwarding_is_not_its_attempt() {
    let closed = VolunteerReport::Event(VolunteerEvent::TunnelClosed(ClosedTunnel {
        id: 9,
        between: [3, 5],
        reason: TunnelCloseReason::Idle,
        bytes_a_to_c: 1,
        bytes_c_to_a: 1,
        duration: std::time::Duration::from_secs(1),
    }));
    assert_eq!(VolunteerRelayReport::of(&closed), None);
}
