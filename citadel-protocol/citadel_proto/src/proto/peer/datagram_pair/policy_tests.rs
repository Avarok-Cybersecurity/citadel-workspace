use super::*;
use citadel_types::proto::{PathClass, PathClasses, PathKind, PathRule};
use std::time::Duration;

#[test]
fn a_direct_path_outranks_the_pair_which_outranks_nothing() {
    use PeerDatagramPath::*;
    assert_eq!(PEER_DATAGRAM_ORDER, [DirectQuic, DirectWebRtc, EdgePair]);
    assert_eq!(best_peer_datagram_path(true, true, true), Some(DirectQuic));
    assert_eq!(
        best_peer_datagram_path(false, true, true),
        Some(DirectWebRtc)
    );
    assert_eq!(best_peer_datagram_path(false, false, true), Some(EdgePair));
    assert_eq!(best_peer_datagram_path(false, false, false), None);
}

#[test]
fn a_pair_carries_only_a_connection_with_no_direct_route() {
    assert!(pair_may_carry(None));
    assert!(!pair_may_carry(Some(7)));
}

#[test]
fn the_lower_cid_opens_and_equal_cids_open_nothing() {
    assert!(opens_datagram_pair(1, 2));
    assert!(!opens_datagram_pair(2, 1));
    assert!(!opens_datagram_pair(3, 3));
}

/// A policy whose `vpn_on` path, if any, carries the `Vpn` class.
fn policy(vpn_on: Option<PathKind>) -> PathPolicy {
    let rules = PathKind::ALL
        .into_iter()
        .map(|kind| PathRule {
            kind,
            enabled: true,
            attempt_timeout: Duration::from_secs(5),
            cost_weight: 1,
            classes: match Some(kind) == vpn_on {
                true => PathClasses::ALL.union(PathClasses::of(&[PathClass::Vpn])),
                false => PathClasses::ALL,
            },
        })
        .collect();
    PathPolicy::new(rules, PathClasses::NONE).unwrap()
}

/// A pair is our relay as TURN is: the Turn rule decides, not the server relay's.
#[test]
fn vpn_rides_a_pair_only_when_the_admin_lets_the_turn_path_carry_it() {
    assert!(!pair_carries_vpn(None));
    assert!(!pair_carries_vpn(Some(&policy(None))));
    assert!(!pair_carries_vpn(Some(&policy(Some(
        PathKind::ServerRelay
    )))));
    assert!(!pair_carries_vpn(Some(&policy(Some(PathKind::Direct)))));
    assert_eq!(
        pair_carries_vpn(Some(&policy(Some(PathKind::Turn)))),
        cfg!(feature = "vpn")
    );
}
