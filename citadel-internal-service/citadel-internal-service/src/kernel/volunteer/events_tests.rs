use std::time::Duration;

use citadel_internal_service_types::{VolunteerStopReason, VolunteerTunnelEvent};
use citadel_sdk::prelude::volunteer_relay::{
    AcceptedTunnel, ClosedTunnel, TunnelCloseReason, TunnelEnd, VolunteerEvent, VolunteerRefusal,
};
use citadel_sdk::prelude::{PathClasses, VolunteerReport};

use super::tunnel_event;

fn closed(reason: TunnelCloseReason) -> VolunteerReport {
    VolunteerReport::Event(VolunteerEvent::TunnelClosed(ClosedTunnel {
        id: 9,
        between: [3, 5],
        reason,
        bytes_a_to_c: 1_000,
        bytes_c_to_a: 500,
        duration: Duration::from_secs(42),
    }))
}

#[test]
fn an_opened_tunnel_names_both_peers() {
    let opened = VolunteerReport::Event(VolunteerEvent::TunnelOpened {
        id: 9,
        a: TunnelEnd { peer: 3, tid: 1 },
        c: TunnelEnd { peer: 5, tid: 2 },
    });
    assert_eq!(
        tunnel_event(&opened),
        Some(VolunteerTunnelEvent::Started { between: [3, 5] })
    );
}

#[test]
fn a_closed_tunnel_tells_why_how_long_and_how_much_both_ways() {
    assert_eq!(
        tunnel_event(&closed(TunnelCloseReason::LegLost)),
        Some(VolunteerTunnelEvent::Stopped {
            between: [3, 5],
            reason: VolunteerStopReason::LinkLost,
            bytes: 1_500,
            seconds: 42,
        })
    );
    for (sdk, told) in [
        (
            TunnelCloseReason::EndpointClosed,
            VolunteerStopReason::PeerDone,
        ),
        (TunnelCloseReason::Idle, VolunteerStopReason::Idle),
        (
            TunnelCloseReason::VolunteerStopped,
            VolunteerStopReason::YouStopped,
        ),
        (TunnelCloseReason::ProtocolError, VolunteerStopReason::Other),
    ] {
        let Some(VolunteerTunnelEvent::Stopped { reason, .. }) = tunnel_event(&closed(sdk)) else {
            panic!("{sdk:?} is told");
        };
        assert_eq!(reason, told);
    }
}

#[test]
fn reports_about_this_node_as_an_end_or_a_refusal_are_not_told() {
    let refused = VolunteerReport::Event(VolunteerEvent::Refused {
        requester: 3,
        reason: VolunteerRefusal::Disabled,
    });
    let accepted = VolunteerReport::Accepted(AcceptedTunnel {
        attempt_id: 1,
        forwarder: 2,
        requester: 3,
        tid: 4,
        classes: PathClasses::NONE,
    });
    assert_eq!(tunnel_event(&refused), None);
    assert_eq!(tunnel_event(&accepted), None);
    assert_eq!(tunnel_event(&VolunteerReport::Failed { target: 5 }), None);
}
