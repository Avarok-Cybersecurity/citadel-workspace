use bytes::Bytes;
use proptest::prelude::*;
use std::time::Duration;

use crate::fragment::*;
use crate::frame::{Frame, FRAGMENT_HEADER_LEN};

const T0: Duration = Duration::from_secs(100);

fn encoded_len(frame: &Frame) -> usize {
    frame.encode().len()
}

#[test]
fn a_packet_that_fits_is_one_frame() {
    let frames = outbound(Bytes::from(vec![7; 1280]), 1281, 0).unwrap();
    assert_eq!(frames, vec![Frame::Packet(Bytes::from(vec![7; 1280]))]);
}

#[test]
fn the_documented_budgets_split_as_the_plan_says() {
    // 04 §4.5: 1252 and 1248 split a 1280-byte packet in two.
    for budget in [1252, 1248, 1219] {
        let frames = outbound(Bytes::from(vec![1; 1280]), budget, 9).unwrap();
        assert_eq!(frames.len(), 2, "budget {budget}");
        assert!(frames.iter().all(|f| encoded_len(f) <= budget));
    }
}

#[test]
fn a_path_too_narrow_for_four_fragments_is_refused() {
    let budget = 1280 / 4 + FRAGMENT_HEADER_LEN - 1;
    assert_eq!(
        outbound(Bytes::from(vec![0; 1280]), budget, 0),
        Err(OutboundError::PathTooNarrow {
            budget,
            packet: 1280
        })
    );
    assert!(outbound(Bytes::from(vec![0; 1280]), budget + 1, 0).is_ok());
}

#[test]
fn reassembly_is_bounded_in_count_and_time() {
    let mut r = Reassembler::default();
    for id in 0..(REASSEMBLY_PACKETS as u16 + 10) {
        let first = outbound(Bytes::from(vec![0; 100]), 60, id)
            .unwrap()
            .remove(0);
        assert_eq!(r.inbound(first, T0), None);
    }
    assert_eq!(r.held(), REASSEMBLY_PACKETS);
    // Past the hold, everything held is discarded on the next fragment.
    let late = outbound(Bytes::from(vec![0; 100]), 60, 999)
        .unwrap()
        .remove(0);
    r.inbound(late, T0 + REASSEMBLY_HOLD);
    assert_eq!(r.held(), 1);
}

#[test]
fn a_duplicate_fragment_discards_the_packet() {
    let mut r = Reassembler::default();
    let frames = outbound(Bytes::from(vec![3; 100]), 60, 1).unwrap();
    assert_eq!(r.inbound(frames[0].clone(), T0), None);
    assert_eq!(r.inbound(frames[0].clone(), T0), None);
    assert_eq!(r.held(), 0);
}

proptest! {
    #[test]
    fn split_then_reassembled_in_any_order_is_the_packet(
        packet in proptest::collection::vec(any::<u8>(), 1..1400),
        budget in 400usize..1500,
        id in any::<u16>(),
        seed in any::<u64>(),
    ) {
        let packet = Bytes::from(packet);
        let Ok(mut frames) = outbound(packet.clone(), budget, id) else {
            return Ok(());
        };
        prop_assert!(frames.iter().all(|f| encoded_len(f) <= budget));
        let n = frames.len();
        frames.rotate_left((seed as usize) % n);
        let mut r = Reassembler::default();
        let mut out = None;
        for f in frames {
            if let Some(p) = r.inbound(f, T0) {
                out = Some(p);
            }
        }
        prop_assert_eq!(out, Some(packet));
        prop_assert_eq!(r.held(), 0);
    }
}
