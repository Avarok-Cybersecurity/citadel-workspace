use citadel_types::proto::volunteer::{AcceptedTunnel, AttemptRefusal, ReadyTunnel};
use citadel_types::proto::{PathClass, PathClasses};

use super::super::driver::VolunteerReport;
use super::{TunnelNotice, TunnelNotices};

#[test]
fn the_requester_s_end_carries_the_volunteer_s_mtu() {
    let notices = TunnelNotices::default();
    let rx = notices.subscribe(3);
    notices.note(&VolunteerReport::Ready(ReadyTunnel {
        target: 3,
        forwarder: 2,
        tid: 9,
        peer_rtt: None,
        mtu: 1247,
    }));
    let want = TunnelNotice {
        forwarder: 2,
        tid: 9,
        mtu: Some(1247),
        classes: None,
    };
    assert_eq!(*rx.borrow(), Some(want));
}

#[test]
fn the_target_s_end_carries_the_granted_classes_under_the_requester() {
    let notices = TunnelNotices::default();
    let classes = PathClasses::of(&[PathClass::Control, PathClass::Msg]);
    notices.note(&VolunteerReport::Accepted(AcceptedTunnel {
        attempt_id: 1,
        forwarder: 2,
        requester: 1,
        tid: 4,
        classes,
    }));
    let want = TunnelNotice {
        forwarder: 2,
        tid: 4,
        mtu: None,
        classes: Some(classes),
    };
    assert_eq!(*notices.subscribe(1).borrow(), Some(want));
    assert_eq!(*notices.subscribe(2).borrow(), None, "not the forwarder's");
}

#[test]
fn a_report_naming_no_tunnel_changes_nothing() {
    let notices = TunnelNotices::default();
    notices.note(&VolunteerReport::Failed { target: 3 });
    notices.note(&VolunteerReport::NotStarted {
        target: 3,
        reason: AttemptRefusal::BelowVersion,
    });
    assert_eq!(*notices.subscribe(3).borrow(), None);
}
