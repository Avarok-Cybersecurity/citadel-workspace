use std::time::Duration;

use citadel_types::proto::{LinkSample, PathClass, PathClasses, PathMeasurement};

use super::VolunteerSlot;

fn sample(at: Duration, rtt_ms: u64) -> LinkSample {
    LinkSample {
        at,
        rtt: Some(Duration::from_millis(rtt_ms)),
        sent_packets: 10,
        lost_packets: 0,
        sent_bytes: 1_000,
        received_bytes: 0,
        cwnd_bytes: None,
    }
}

fn msg() -> PathClasses {
    PathClasses::of(&[PathClass::Control, PathClass::Msg])
}

#[test]
fn nothing_held_is_no_route() {
    let slot = VolunteerSlot::default();
    assert_eq!(slot.route(), None);
    assert_eq!(slot.forwarder(), None);
}

#[test]
fn a_held_route_is_unmeasured_until_its_own_counters_are_read() {
    let slot = VolunteerSlot::default();
    let epoch = slot.held(7, msg());
    let route = slot.route().expect("held");
    assert_eq!(route.measurement, PathMeasurement::NONE);
    assert_eq!((route.granted, route.closing), (msg(), false));
    assert_eq!(slot.forwarder(), Some(7));
    assert!(slot.observe(epoch, |at| sample(at, 40)));
    let route = slot.route().unwrap();
    assert_eq!(route.measurement.rtt, Some(Duration::from_millis(40)));
    assert_eq!(route.measurement.samples, 1);
}

#[test]
fn a_new_route_starts_its_own_measurement_and_an_old_reader_stops() {
    let slot = VolunteerSlot::default();
    let old = slot.held(7, msg());
    assert!(slot.observe(old, |at| sample(at, 40)));
    let new = slot.held(8, msg());
    assert!(
        !slot.observe(old, |at| sample(at, 40)),
        "the old route's reader stops"
    );
    assert_eq!(slot.route().unwrap().measurement, PathMeasurement::NONE);
    assert!(slot.observe(new, |at| sample(at, 90)));
    assert_eq!(
        slot.route().unwrap().measurement.rtt,
        Some(Duration::from_millis(90))
    );
}

#[test]
fn a_cleared_slot_holds_nothing_and_reads_nothing() {
    let slot = VolunteerSlot::default();
    let epoch = slot.held(7, msg());
    slot.cleared();
    assert_eq!(slot.route(), None);
    assert!(!slot.observe(epoch, |at| sample(at, 40)));
}

#[test]
fn only_the_held_route_winds_down() {
    let slot = VolunteerSlot::default();
    let old = slot.held(7, msg());
    let _new = slot.held(8, msg());
    slot.closing(old);
    assert!(
        !slot.route().unwrap().closing,
        "an earlier route's close is not this one's"
    );
    let epoch = slot.held(9, msg());
    slot.closing(epoch);
    assert!(slot.route().unwrap().closing);
}

#[test]
fn the_volunteer_carrying_a_taken_route_is_named_only_while_the_path_is_peer_relay() {
    use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
    let cell = P2pPathCell::server_relayed();
    let _ = cell.volunteer_slot().held(7, msg());
    assert_eq!(cell.volunteer_via(), None, "held, not taken");
    cell.volunteer_slot().taken();
    assert!(cell.volunteer_slot().route().is_none(), "no longer held");
    assert_eq!(cell.volunteer_via(), None, "not on the route yet");
    cell.set(P2pRoute::PeerRelay);
    assert_eq!(cell.volunteer_via(), Some(7));
    cell.set(P2pRoute::Direct);
    assert_eq!(cell.volunteer_via(), None, "left it");
}
