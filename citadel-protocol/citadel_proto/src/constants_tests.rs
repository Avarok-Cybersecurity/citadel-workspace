use super::*;

/// The answered-elsewhere notice goes to 0.12.11 and later only: a 0.12.9 or 0.12.10 node,
/// the account's first device, keeps its single-device ring. Control: set
/// `MULTI_DEVICE_SESSIONS_SINCE` to the floor → the 0.12.9 case fails.
#[test]
fn only_a_multi_device_node_reads_the_multi_device_notices() {
    let at = |p: usize| Some(Semver::new(0, 12, p).to_u32().unwrap());
    for older in [9, 10] {
        assert!(!protocol_version_at_least(
            at(older),
            MULTI_DEVICE_SESSIONS_SINCE
        ));
    }
    assert!(protocol_version_at_least(
        at(11),
        MULTI_DEVICE_SESSIONS_SINCE
    ));
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        MULTI_DEVICE_SESSIONS_SINCE
    ));
}

fn version(major: usize, minor: usize, patch: usize) -> Option<u32> {
    Some(Semver::new(major, minor, patch).to_u32().unwrap())
}

#[test]
fn this_node_carries_the_negotiation_lane_and_the_previous_patch_does_not() {
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        NEGOTIATION_SINCE
    ));
    assert!(!protocol_version_at_least(
        version(0, 12, 2),
        NEGOTIATION_SINCE
    ));
}

#[test]
fn this_node_binds_p2p_keys_and_the_previous_patch_does_not() {
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        IDENTITY_BOUND_SEAL_SINCE
    ));
    assert!(!protocol_version_at_least(
        version(0, 12, 2),
        IDENTITY_BOUND_SEAL_SINCE
    ));
}

#[test]
fn this_node_shares_a_lost_path_and_the_previous_patch_does_not() {
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        PATH_LOSS_SHARED_SINCE
    ));
    assert!(!protocol_version_at_least(
        version(0, 12, 3),
        PATH_LOSS_SHARED_SINCE
    ));
    assert!(!protocol_version_at_least(None, PATH_LOSS_SHARED_SINCE));
}

#[test]
fn this_node_runs_the_security_key_ceremony_and_the_previous_patch_does_not() {
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        SECURITY_KEY_CEREMONY_SINCE
    ));
    assert!(!protocol_version_at_least(
        version(0, 12, 2),
        SECURITY_KEY_CEREMONY_SINCE
    ));
}

#[test]
fn this_node_carries_group_integrity_and_the_previous_patch_does_not() {
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        GROUP_INTEGRITY_SINCE
    ));
    assert!(!protocol_version_at_least(
        version(0, 12, 4),
        GROUP_INTEGRITY_SINCE
    ));
}

#[test]
fn this_node_supports_media_transport_offers() {
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
}

#[test]
fn an_older_or_unknown_version_is_not_at_least() {
    assert!(!protocol_version_at_least(
        version(0, 10, 0),
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
    assert!(!protocol_version_at_least(
        version(0, 9, 7),
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
    assert!(!protocol_version_at_least(
        None,
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
    assert!(!protocol_version_at_least(
        Some(u32::MAX),
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
}

#[test]
fn a_newer_version_is_at_least() {
    assert!(protocol_version_at_least(
        version(0, 10, 1),
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
    assert!(protocol_version_at_least(
        version(0, 11, 0),
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
    assert!(protocol_version_at_least(
        version(1, 0, 0),
        MEDIA_TRANSPORT_OFFER_SINCE
    ));
}

/// Volunteer relaying stays inert until the release that ships all of it (V13). Raising
/// `PATCH_VERSION` to 18 fails this on purpose: that release must decide, here, that the server,
/// agent and SDK halves are all in it.
#[cfg(not(feature = "nat-lab"))]
#[test]
fn volunteer_relaying_is_not_yet_active_in_this_build() {
    assert!(!protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        PEER_RELAY_SINCE
    ));
    assert!(protocol_version_at_least(
        version(0, 12, 18),
        PEER_RELAY_SINCE
    ));
    // 17 shipped without it (ENDED_PAIRS_SINCE), so a 0.12.17 node is never sent a tunnel.
    assert!(!protocol_version_at_least(
        version(0, 12, 17),
        PEER_RELAY_SINCE
    ));
}

/// The NAT lab's build is the one build in which volunteer relaying is active.
#[cfg(feature = "nat-lab")]
#[test]
fn the_nat_lab_build_claims_the_volunteer_relaying_version() {
    assert!(protocol_version_at_least(
        Some(*PROTOCOL_VERSION),
        PEER_RELAY_SINCE
    ));
}
