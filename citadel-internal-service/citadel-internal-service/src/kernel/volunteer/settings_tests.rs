use citadel_internal_service_types::{
    PeerRelayConsent, VolunteerBandwidth, VolunteerMode, VolunteerSettings,
};
use citadel_sdk::prelude::volunteer_relay::{PeerRelayUse, RelayScope, VolunteerRelayConfig};
use citadel_sdk::prelude::PathClass;

use super::{node_settings, volunteer_config};

fn on(bandwidth: VolunteerBandwidth, help_with_calls: bool) -> VolunteerMode {
    VolunteerMode {
        enabled: true,
        bandwidth,
        help_with_calls,
    }
}

#[test]
fn an_account_that_never_chose_does_not_volunteer_but_may_be_carried() {
    let s = node_settings(VolunteerSettings::UNCHOSEN);
    assert_eq!(s.volunteer, VolunteerRelayConfig::DISABLED);
    assert_eq!(
        s.use_policy,
        PeerRelayUse::Volunteers(RelayScope::SameWorkspace)
    );
    assert!(!s.relay_only);
}

#[test]
fn turned_off_is_disabled_whatever_else_was_chosen() {
    let mode = VolunteerMode {
        enabled: false,
        ..on(VolunteerBandwidth::Mbit20, true)
    };
    assert_eq!(volunteer_config(mode), VolunteerRelayConfig::DISABLED);
}

#[test]
fn each_bandwidth_sets_the_total_and_no_tunnel_takes_more_than_it() {
    for (bandwidth, total, tunnel) in [
        (VolunteerBandwidth::Mbit1, 1_000, 1_000),
        (VolunteerBandwidth::Mbit5, 5_000, 2_000),
        (VolunteerBandwidth::Mbit20, 20_000, 2_000),
    ] {
        let c = volunteer_config(on(bandwidth, false));
        assert!(c.enabled());
        assert_eq!((c.max_total_kbps(), c.max_tunnel_kbps()), (total, tunnel));
    }
}

#[test]
fn calls_are_forwarded_only_when_asked() {
    let without = volunteer_config(on(VolunteerBandwidth::Mbit5, false));
    let with = volunteer_config(on(VolunteerBandwidth::Mbit5, true));
    assert!(!without.classes().contains(PathClass::Media));
    assert!(with.classes().contains(PathClass::Media));
    for c in [without, with] {
        assert!(c.classes().contains(PathClass::Control));
        assert!(c.classes().contains(PathClass::Msg));
    }
}

#[test]
fn never_refuses_being_carried() {
    let s = node_settings(VolunteerSettings {
        relay_use: PeerRelayConsent::Never,
        ..VolunteerSettings::UNCHOSEN
    });
    assert_eq!(s.use_policy, PeerRelayUse::Never);
}
