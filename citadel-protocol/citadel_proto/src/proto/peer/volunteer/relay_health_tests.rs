//! Relay health over the session's directory: a volunteer whose tunnel loses heavily while the
//! pair's own leg to it stays clean is avoided for that target; a lossy or unmeasured leg, or a
//! leg no longer direct, convicts nobody.

use std::time::Duration;

use citadel_types::proto::volunteer::{
    AvoidedVolunteers, NodeSettings, PeerRelayUse, RelayScope, VolunteerRelayConfig,
};
use citadel_types::proto::PathMeasurement;

use super::facts::PeerFacts;
use super::hubs::{VolunteerHub, VolunteerHubs};

const B: u64 = 2;
const C: u64 = 3;
const SUSTAIN: Duration = Duration::from_secs(10);

fn hub() -> std::sync::Arc<VolunteerHub> {
    let hubs = VolunteerHubs::default();
    let settings = NodeSettings {
        volunteer: VolunteerRelayConfig::DISABLED,
        use_policy: PeerRelayUse::Volunteers(RelayScope::SameWorkspace),
        relay_only: false,
    };
    hubs.set(1, settings, None, Box::new(|_| {}));
    let hub = hubs.subscribe(1).borrow().clone().unwrap();
    hub
}

fn leg(hub: &VolunteerHub, direct: bool, loss: Option<f64>) {
    let facts = PeerFacts {
        version: None,
        direct,
        max_datagram: Some(1252),
        rtt: Some(Duration::from_millis(9)),
    };
    let _ = hub.peers.update(B, facts);
    hub.peers.set_leg_loss(B, loss);
}

fn route(loss: f64) -> PathMeasurement {
    PathMeasurement {
        loss_pct: Some(loss),
        measured_for: SUSTAIN,
        ..PathMeasurement::NONE
    }
}

fn judged(direct: bool, leg_loss: Option<f64>, route_loss: f64) -> bool {
    citadel_io::tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(citadel_io::tokio::task::LocalSet::new().run_until(async {
            let hub = hub();
            leg(&hub, direct, leg_loss);
            let mut avoided = AvoidedVolunteers::default();
            let fault = hub.avoid_if_faulty(&mut avoided, B, C, &route(route_loss), SUSTAIN);
            assert_eq!(
                fault,
                avoided.avoids(B, C, Duration::ZERO),
                "avoided iff faulty"
            );
            fault
        }))
}

#[test]
fn a_lossy_tunnel_over_a_clean_leg_avoids_its_volunteer_for_the_target() {
    assert!(judged(true, Some(0.0), 10.0));
}

#[test]
fn a_lossy_or_unmeasured_or_lost_leg_convicts_nobody() {
    assert!(!judged(true, Some(3.0), 10.0), "the leg itself loses");
    assert!(!judged(true, None, 10.0), "the leg is unmeasured");
    assert!(!judged(false, Some(0.0), 10.0), "no longer a direct leg");
    assert!(!judged(true, Some(0.0), 1.0), "the tunnel is fine");
}
