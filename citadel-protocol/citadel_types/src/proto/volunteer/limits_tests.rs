//! A volunteer's own limits: every resource with a limit in all and one for any single peer,
//! each checked in the core, failing fast with what was wrong.

use super::limits::{NetworkLimits, ResourceLimit, VolunteerLimits, VolunteerLimitsError};

fn network(
    total_kbps: u32,
    peer_kbps: u32,
    total_tunnels: u16,
    peer_tunnels: u16,
) -> VolunteerLimits {
    VolunteerLimits {
        network: NetworkLimits {
            bandwidth_kbps: ResourceLimit {
                total: total_kbps,
                per_peer: peer_kbps,
            },
            tunnels: ResourceLimit {
                total: total_tunnels,
                per_peer: peer_tunnels,
            },
        },
    }
}

#[test]
fn the_defaults_are_the_caps_volunteers_had_before() {
    assert_eq!(VolunteerLimits::DEFAULTS, network(5_000, 2_000, 4, 4));
    assert_eq!(VolunteerLimits::DEFAULTS.check(), Ok(()));
}

#[test]
fn the_maxima_are_themselves_valid_limits() {
    assert_eq!(VolunteerLimits::MAXIMA.check(), Ok(()));
    let n = VolunteerLimits::MAXIMA.network;
    assert_eq!(n.tunnels.total, VolunteerLimits::MAX_TUNNELS);
    assert_eq!(n.bandwidth_kbps.total, VolunteerLimits::MAX_BANDWIDTH_KBPS);
}

#[test]
fn total_tunnels_must_be_between_one_and_the_maximum() {
    use VolunteerLimitsError::TotalTunnelsOutOfRange;
    assert_eq!(
        network(5_000, 2_000, 0, 0).check(),
        Err(TotalTunnelsOutOfRange(0))
    );
    let over = VolunteerLimits::MAX_TUNNELS + 1;
    assert_eq!(
        network(5_000, 2_000, over, 1).check(),
        Err(TotalTunnelsOutOfRange(over))
    );
}

#[test]
fn tunnels_per_peer_must_be_at_least_one_and_at_most_the_total() {
    use VolunteerLimitsError::PeerTunnelsOutOfRange;
    let none = network(5_000, 2_000, 4, 0).check();
    assert_eq!(
        none,
        Err(PeerTunnelsOutOfRange {
            per_peer: 0,
            total: 4
        })
    );
    let above = network(5_000, 2_000, 4, 5).check();
    assert_eq!(
        above,
        Err(PeerTunnelsOutOfRange {
            per_peer: 5,
            total: 4
        })
    );
    assert_eq!(network(5_000, 2_000, 4, 1).check(), Ok(()));
}

#[test]
fn total_bandwidth_must_be_between_one_kbit_and_the_maximum() {
    use VolunteerLimitsError::BandwidthOutOfRange;
    assert_eq!(network(0, 0, 4, 4).check(), Err(BandwidthOutOfRange(0)));
    let over = VolunteerLimits::MAX_BANDWIDTH_KBPS + 1;
    assert_eq!(
        network(over, 1, 4, 4).check(),
        Err(BandwidthOutOfRange(over))
    );
}

#[test]
fn bandwidth_per_peer_must_be_at_least_one_kbit_and_at_most_the_total() {
    use VolunteerLimitsError::PeerBandwidthOutOfRange;
    let none = network(5_000, 0, 4, 4).check();
    assert_eq!(
        none,
        Err(PeerBandwidthOutOfRange {
            per_peer: 0,
            total: 5_000
        })
    );
    let above = network(5_000, 5_001, 4, 4).check();
    assert_eq!(
        above,
        Err(PeerBandwidthOutOfRange {
            per_peer: 5_001,
            total: 5_000
        })
    );
    assert_eq!(network(5_000, 5_000, 4, 4).check(), Ok(()));
}

#[test]
fn limits_cross_serde_with_their_resource_names() {
    let json = serde_json::to_value(VolunteerLimits::DEFAULTS).unwrap();
    assert_eq!(json["network"]["bandwidth_kbps"]["per_peer"], 2_000);
    assert_eq!(json["network"]["tunnels"]["total"], 4);
    let back: VolunteerLimits = serde_json::from_value(json).unwrap();
    assert_eq!(back, VolunteerLimits::DEFAULTS);
}
