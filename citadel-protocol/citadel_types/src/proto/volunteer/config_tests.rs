use std::time::Duration;

use super::*;
use crate::proto::volunteer::{Bound, ResourceLimit, VpnRelayLimits, VpnRelayLimitsError};
use crate::proto::{PathClass, PathClasses};

fn classes() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

/// `tunnels` in all and for any one peer, `total` kbit/s in all and `per` for any one peer.
fn lim(tunnels: u16, total: u32, per: u32) -> VolunteerLimits {
    VolunteerLimits {
        network: NetworkLimits {
            bandwidth_kbps: ResourceLimit {
                total,
                per_peer: per,
            },
            tunnels: ResourceLimit {
                total: tunnels,
                per_peer: tunnels,
            },
        },
    }
}

fn build(tunnels: u16, total: u32, per: u32) -> Result<VolunteerRelayConfig, VolunteerConfigError> {
    VolunteerRelayConfig::new(
        lim(tunnels, total, per),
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
    assert_eq!(c.limits(), &VolunteerLimits::DEFAULTS);
    assert!(
        !c.classes().contains(PathClass::Media),
        "calls are opt-in for a volunteer"
    );
    assert!(c.classes().contains(PathClass::Control));
    let rebuilt = VolunteerRelayConfig::new(
        VolunteerLimits::DEFAULTS,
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
    assert_eq!(d.limits(), &VolunteerLimits::NONE);
}

#[test]
fn each_bound_is_checked() {
    use VolunteerConfigError::Limits;
    use VolunteerLimitsError::*;
    assert_eq!(build(0, 10, 5), Err(Limits(TotalTunnelsOutOfRange(0))));
    assert_eq!(build(17, 10, 5), Err(Limits(TotalTunnelsOutOfRange(17))));
    assert_eq!(build(1, 0, 0), Err(Limits(BandwidthOutOfRange(0))));
    let above = PeerBandwidthOutOfRange {
        per_peer: 6,
        total: 5,
    };
    assert_eq!(build(1, 5, 6), Err(Limits(above)));
    assert!(build(16, 6, 6).is_ok());
    let no_control = VolunteerRelayConfig::new(
        lim(1, 5, 5),
        PathClasses::of(&[PathClass::Msg]),
        RelayScope::SameWorkspace,
        Duration::from_secs(60),
        4,
    );
    assert_eq!(no_control, Err(VolunteerConfigError::NoControl));
    for idle in [Duration::from_secs(9), Duration::from_secs(301)] {
        let c =
            VolunteerRelayConfig::new(lim(1, 5, 5), classes(), RelayScope::SameWorkspace, idle, 4);
        assert_eq!(c, Err(VolunteerConfigError::IdleTimeoutOutOfRange(idle)));
    }
    let no_requests = VolunteerRelayConfig::new(
        lim(1, 5, 5),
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

    let too_many = good.replace("\"tunnels\":{\"total\":4", "\"tunnels\":{\"total\":99");
    assert_ne!(too_many, good, "the edit applied");
    assert!(serde_json::from_str::<VolunteerRelayConfig>(&too_many).is_err());

    let off_with_caps = off.replace("\"tunnels\":{\"total\":0", "\"tunnels\":{\"total\":3");
    assert_ne!(off_with_caps, off, "the edit applied");
    assert!(serde_json::from_str::<VolunteerRelayConfig>(&off_with_caps).is_err());
}

#[test]
fn vpn_relay_is_off_by_default_and_only_on_while_volunteering() {
    assert!(!VolunteerRelayConfig::CONSERVATIVE.vpn_relay());
    assert!(!VolunteerRelayConfig::DISABLED.vpn_relay());
    assert!(!build(4, 5_000, 2_000).unwrap().vpn_relay());
    assert!(VolunteerRelayConfig::CONSERVATIVE
        .with_vpn_relay(true)
        .vpn_relay());
    assert!(!VolunteerRelayConfig::DISABLED
        .with_vpn_relay(true)
        .vpn_relay());
}

#[test]
fn a_record_from_before_vpn_relay_reads_as_off() {
    // The fields this release wrote, in order, without the appended boolean.
    let c = VolunteerRelayConfig::CONSERVATIVE;
    let old = bincode::serialize(&(
        c.enabled(),
        c.limits(),
        c.classes(),
        c.scope(),
        c.idle_timeout(),
        c.requests_per_minute(),
    ))
    .unwrap();
    let read: VolunteerRelayConfig = citadel_io::decode::deserialize(&old).unwrap();
    assert_eq!(read, c);
    assert!(!read.vpn_relay());
    let on = c.with_vpn_relay(true);
    let round: VolunteerRelayConfig =
        citadel_io::decode::deserialize(&bincode::serialize(&on).unwrap()).unwrap();
    assert!(round.vpn_relay());
}

#[test]
fn vpn_limits_default_to_unlimited_and_are_checked() {
    let c = VolunteerRelayConfig::CONSERVATIVE;
    assert_eq!(c.vpn_limits(), VpnRelayLimits::UNLIMITED);
    let zero = VpnRelayLimits {
        bandwidth_kbps: ResourceLimit {
            total: Bound::AtMost(0),
            per_peer: Bound::AtMost(0),
        },
    };
    assert_eq!(
        c.clone().with_vpn_limits(zero),
        Err(VolunteerConfigError::VpnLimits(VpnRelayLimitsError::Zero))
    );
    let some = VpnRelayLimits {
        bandwidth_kbps: ResourceLimit {
            total: Bound::AtMost(10_000),
            per_peer: Bound::AtMost(2_000),
        },
    };
    let limited = c.with_vpn_limits(some).unwrap();
    let round: VolunteerRelayConfig =
        citadel_io::decode::deserialize(&bincode::serialize(&limited).unwrap()).unwrap();
    assert_eq!(round.vpn_limits(), some);
}
