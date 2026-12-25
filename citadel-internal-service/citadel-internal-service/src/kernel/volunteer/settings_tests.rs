use citadel_internal_service_types::{PeerRelayConsent, VolunteerMode, VolunteerSettings};
use citadel_sdk::prelude::volunteer_relay::{
    PeerRelayUse, RelayScope, ResourceLimit, VolunteerConfigError, VolunteerLimits,
    VolunteerLimitsError, VolunteerRelayConfig,
};
use citadel_sdk::prelude::PathClass;

use super::{node_settings, volunteer_config};

fn on(limits: VolunteerLimits, help_with_calls: bool) -> VolunteerMode {
    VolunteerMode {
        enabled: true,
        limits,
        help_with_calls,
        ..VolunteerMode::OFF
    }
}

#[test]
fn an_account_that_never_chose_does_not_volunteer_but_may_be_carried() {
    let s = node_settings(VolunteerSettings::UNCHOSEN).unwrap();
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
        ..on(VolunteerLimits::DEFAULTS, true)
    };
    assert_eq!(volunteer_config(mode), Ok(VolunteerRelayConfig::DISABLED));
}

#[test]
fn the_chosen_limits_are_the_volunteers_limits() {
    let mut chosen = VolunteerLimits::DEFAULTS;
    chosen.network.bandwidth_kbps = ResourceLimit {
        total: 20_000,
        per_peer: 3_000,
    };
    chosen.network.tunnels = ResourceLimit {
        total: 8,
        per_peer: 2,
    };
    let c = volunteer_config(on(chosen, false)).unwrap();
    assert!(c.enabled());
    assert_eq!(c.limits(), &chosen);
}

#[test]
fn limits_outside_the_cores_bounds_are_refused_on_or_off() {
    let mut bad = VolunteerLimits::DEFAULTS;
    bad.network.tunnels = ResourceLimit {
        total: 4,
        per_peer: 5,
    };
    let why = VolunteerConfigError::Limits(VolunteerLimitsError::PeerTunnelsOutOfRange {
        per_peer: 5,
        total: 4,
    });
    assert_eq!(volunteer_config(on(bad, false)), Err(why.clone()));
    let off = VolunteerMode {
        enabled: false,
        ..on(bad, false)
    };
    assert_eq!(volunteer_config(off), Err(why));
}

#[test]
fn calls_are_forwarded_only_when_asked() {
    let without = volunteer_config(on(VolunteerLimits::DEFAULTS, false)).unwrap();
    let with = volunteer_config(on(VolunteerLimits::DEFAULTS, true)).unwrap();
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
    })
    .unwrap();
    assert_eq!(s.use_policy, PeerRelayUse::Never);
}

#[test]
fn vpn_relay_and_its_limits_reach_the_config_only_while_volunteering() {
    use citadel_sdk::prelude::volunteer_relay::{Bound, VpnRelayLimits};
    let limits = VpnRelayLimits {
        bandwidth_kbps: ResourceLimit {
            total: Bound::AtMost(300_000),
            per_peer: Bound::AtMost(50_000),
        },
    };
    let mode = VolunteerMode {
        vpn_relay: true,
        vpn_limits: limits,
        ..on(VolunteerLimits::DEFAULTS, false)
    };
    let c = volunteer_config(mode).unwrap();
    assert!(c.vpn_relay());
    assert_eq!(c.vpn_limits(), limits);
    let off = volunteer_config(VolunteerMode {
        enabled: false,
        ..mode
    })
    .unwrap();
    assert!(
        !off.vpn_relay(),
        "VPN relay only while Volunteer Mode is on"
    );
}

#[test]
fn a_zero_vpn_limit_is_refused() {
    use citadel_sdk::prelude::volunteer_relay::{Bound, VpnRelayLimits};
    let mode = VolunteerMode {
        vpn_relay: true,
        vpn_limits: VpnRelayLimits {
            bandwidth_kbps: ResourceLimit {
                total: Bound::AtMost(0),
                per_peer: Bound::Unlimited,
            },
        },
        ..on(VolunteerLimits::DEFAULTS, false)
    };
    assert!(volunteer_config(mode).is_err());
}
