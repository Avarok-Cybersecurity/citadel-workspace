//! A pair's leg: its live route while that route is Direct, over the route's own QUIC connection.

use bytes::Bytes;
use citadel_io::tokio;
use citadel_types::proto::volunteer::Leg;
use citadel_wire::quic::QUIC_DATAGRAM_SEND_BUFFER_BYTES;
use std::time::Duration;

use super::{QuicLeg, VolunteerLink};
use crate::proto::misc::udp_internal_interface::loopback;
use crate::proto::peer::p2p_path::P2pPathCell;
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

#[tokio::test]
async fn a_webrtc_leg_holds_a_burst_its_channel_cannot() {
    use super::{RtcLeg, RTC_LEG_QUEUE};
    tokio::task::LocalSet::new()
        .run_until(async {
            let (channel, mut out) = tokio::sync::mpsc::channel::<Vec<u8>>(2);
            let leg = RtcLeg::spawn(channel);
            let burst = 12;
            assert!(burst <= RTC_LEG_QUEUE);
            for i in 0..burst {
                assert!(
                    Leg::send(&leg, Bytes::from(vec![i as u8])),
                    "frame {i} accepted"
                );
            }
            for i in 0..burst {
                let got = tokio::time::timeout(Duration::from_secs(5), out.recv()).await;
                assert_eq!(got.unwrap().unwrap(), vec![i as u8], "in order, none shed");
            }
        })
        .await
}

#[tokio::test]
async fn a_pair_back_on_the_server_relay_holds_no_route() {
    let l = loopback().await;
    let (link, ends) = VolunteerLink::new();
    let cell = P2pPathCell::server_relayed();
    *cell.volunteer_slot().link.lock() = Some(link.clone());
    link.live(l.client.clone());
    assert!(ends.legs.borrow().is_some());
    cell.fall_back_to_server_relay();
    assert!(ends.legs.borrow().is_none(), "the lost route is still held");
    link.live(l.client.clone());
    cell.close();
    assert!(
        ends.legs.borrow().is_none(),
        "the closed pair's route is still held"
    );
}
