//! A pair's leg: its live route while that route is Direct, over the route's own QUIC connection.

use bytes::Bytes;
use citadel_io::tokio;
use citadel_types::proto::volunteer::Leg;
use citadel_wire::quic::QUIC_DATAGRAM_SEND_BUFFER_BYTES;
use std::time::Duration;

use super::QuicLeg;
use crate::proto::misc::udp_internal_interface::loopback;
use crate::proto::peer::volunteer::pair::{leg_change, LegChange};

#[test]
fn a_direct_live_route_becomes_the_leg() {
    assert_eq!(leg_change(true, Some(4), None), LegChange::Set(4));
}

#[test]
fn a_route_that_is_not_direct_is_no_leg() {
    assert_eq!(leg_change(false, Some(4), None), LegChange::Keep);
    assert_eq!(leg_change(false, Some(4), Some(4)), LegChange::Clear);
}

#[test]
fn a_closed_route_takes_its_leg_with_it() {
    assert_eq!(leg_change(true, None, Some(4)), LegChange::Clear);
}

#[test]
fn a_new_route_replaces_the_leg_and_the_same_one_keeps_it() {
    assert_eq!(leg_change(true, Some(5), Some(4)), LegChange::Set(5));
    assert_eq!(leg_change(true, Some(4), Some(4)), LegChange::Keep);
}

#[tokio::test]
async fn a_quic_leg_sends_a_frame_as_one_datagram_and_reads_its_backlog() {
    let l = loopback().await;
    let leg = QuicLeg(l.client.clone());
    let (queued, capacity) = leg.backlog();
    assert_eq!(capacity, QUIC_DATAGRAM_SEND_BUFFER_BYTES);
    assert!(queued <= capacity);
    assert!(Leg::send(&leg, Bytes::from_static(&[1, 0, 0, 0, 7, 42])));
    let got = tokio::time::timeout(Duration::from_secs(5), l.server.read_datagram())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        &got[..],
        &[1, 0, 0, 0, 7, 42],
        "sent as given: already framed"
    );
}

#[tokio::test]
async fn a_quic_leg_refuses_a_frame_larger_than_a_datagram() {
    let l = loopback().await;
    let leg = QuicLeg(l.client.clone());
    let max = l.client.max_datagram_size().unwrap();
    assert!(!Leg::send(&leg, Bytes::from(vec![1u8; max + 1])));
}
