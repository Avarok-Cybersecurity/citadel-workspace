use std::time::Duration;

use super::*;
use crate::proto::{PathClass, PathClasses};

fn classes() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

fn build(tunnels: u16, total: u32, per: u32) -> Result<VolunteerRelayConfig, VolunteerConfigError> {
    VolunteerRelayConfig::new(
        tunnels,
        total,
        per,
        classes(),
        RelayScope::SameWorkspace,
        Duration::from_secs(60),
        4,
    )
}

#[test]
fn the_owners_caps_are_the_conservative_preset() {
    let c = VolunteerRelayConfig::CONSERVATIVE;
    assert!(c.enabled());
    assert_eq!(
        (c.max_tunnels(), c.max_total_kbps(), c.max_tunnel_kbps()),
        (4, 5_000, 2_000)
    );
    assert!(
        !c.classes().contains(PathClass::Media),
        "calls are opt-in for a volunteer"
    );
    assert!(c.classes().contains(PathClass::Control));
    let rebuilt = VolunteerRelayConfig::new(
        4,
        5_000,
        2_000,
        c.classes(),
        RelayScope::SameWorkspace,
        c.idle_timeout(),
        c.requests_per_minute(),
    );
    assert_eq!(rebuilt, Ok(c), "the preset satisfies its own bounds");
}

#[test]
fn disabled_is_off_with_no_caps() {
    let d = VolunteerRelayConfig::DISABLED;
    assert!(!d.enabled());
    assert_eq!(d.max_tunnels(), 0);
}

#[test]
fn each_bound_is_checked() {
    assert_eq!(
        build(0, 10, 5),
        Err(VolunteerConfigError::TunnelsOutOfRange(0))
    );
    assert_eq!(
        build(17, 10, 5),
        Err(VolunteerConfigError::TunnelsOutOfRange(17))
    );
    assert_eq!(build(1, 0, 0), Err(VolunteerConfigError::NoBandwidth));
    assert_eq!(
        build(1, 5, 6),
        Err(VolunteerConfigError::TunnelAboveTotal {
            tunnel_kbps: 6,
            total_kbps: 5
        })
    );
    assert!(build(16, 6, 6).is_ok());
    let no_control = VolunteerRelayConfig::new(
        1,
        5,
        5,
        PathClasses::of(&[PathClass::Msg]),
        RelayScope::SameWorkspace,
        Duration::from_secs(60),
        4,
    );
    assert_eq!(no_control, Err(VolunteerConfigError::NoControl));
    for idle in [Duration::from_secs(9), Duration::from_secs(301)] {
        let c = VolunteerRelayConfig::new(1, 5, 5, classes(), RelayScope::SameWorkspace, idle, 4);
        assert_eq!(c, Err(VolunteerConfigError::IdleTimeoutOutOfRange(idle)));
    }
    let no_requests = VolunteerRelayConfig::new(
        1,
        5,
        5,
        classes(),
        RelayScope::SameWorkspace,
        Duration::from_secs(60),
        0,
    );
    assert_eq!(no_requests, Err(VolunteerConfigError::NoRequests));
}

#[test]
fn deserialising_checks_the_same_bounds() {
    let good = serde_json::to_string(&VolunteerRelayConfig::CONSERVATIVE).unwrap();
    let back: VolunteerRelayConfig = serde_json::from_str(&good).unwrap();
    assert_eq!(back, VolunteerRelayConfig::CONSERVATIVE);
    let off = serde_json::to_string(&VolunteerRelayConfig::DISABLED).unwrap();
    assert_eq!(
        serde_json::from_str::<VolunteerRelayConfig>(&off).unwrap(),
        VolunteerRelayConfig::DISABLED
    );

    let too_many = good.replace("\"max_tunnels\":4", "\"max_tunnels\":99");
    assert_ne!(too_many, good, "the edit applied");
    assert!(serde_json::from_str::<VolunteerRelayConfig>(&too_many).is_err());

    let off_with_caps = off.replace("\"max_tunnels\":0", "\"max_tunnels\":3");
    assert_ne!(off_with_caps, off, "the edit applied");
    assert!(serde_json::from_str::<VolunteerRelayConfig>(&off_with_caps).is_err());
}
