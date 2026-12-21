use citadel_types::proto::{PathClass, PathClasses};

use super::{agree_route, listens, AgreedRoute, RouteHello};

fn requester(forwarder: u64, mtu: u16) -> RouteHello {
    RouteHello {
        forwarder,
        mtu: Some(mtu),
        classes: None,
    }
}

fn target(forwarder: u64, classes: PathClasses) -> RouteHello {
    RouteHello {
        forwarder,
        mtu: None,
        classes: Some(classes),
    }
}

fn msg() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

#[test]
fn the_requester_s_mtu_and_the_target_s_classes_make_the_route_from_either_end() {
    let want = AgreedRoute {
        forwarder: 2,
        mtu: 1247,
        classes: msg(),
    };
    assert_eq!(
        agree_route(&requester(2, 1247), &target(2, msg())),
        Some(want)
    );
    assert_eq!(
        agree_route(&target(2, msg()), &requester(2, 1247)),
        Some(want)
    );
}

#[test]
fn ends_naming_different_volunteers_agree_nothing() {
    assert_eq!(agree_route(&requester(2, 1247), &target(5, msg())), None);
}

#[test]
fn two_requesters_or_two_targets_agree_nothing() {
    assert_eq!(agree_route(&requester(2, 1247), &requester(2, 1247)), None);
    assert_eq!(agree_route(&target(2, msg()), &target(2, msg())), None);
}

#[test]
fn an_mtu_below_quic_s_minimum_agrees_nothing() {
    assert_eq!(agree_route(&requester(2, 1199), &target(2, msg())), None);
    assert!(agree_route(&requester(2, 1200), &target(2, msg())).is_some());
}

#[test]
fn a_tunnel_granted_no_class_agrees_nothing() {
    assert_eq!(
        agree_route(&requester(2, 1247), &target(2, PathClasses::NONE)),
        None
    );
}

#[test]
fn the_lower_cid_listens_and_the_higher_dials() {
    assert!(listens(1, 3));
    assert!(!listens(3, 1));
}

#[test]
fn a_volunteer_is_explored_from_the_server_relay_and_from_turn_only() {
    use super::super::volunteer_route_keep::explores_from;
    use crate::proto::peer::p2p_path::P2pPath;
    assert!(explores_from(P2pPath::ServerRelay));
    assert!(
        explores_from(P2pPath::Turn),
        "a call on TURN looks for a volunteer (§2.7)"
    );
    assert!(!explores_from(P2pPath::Direct), "Direct costs no one");
    assert!(!explores_from(P2pPath::PeerRelay), "already through one");
}
