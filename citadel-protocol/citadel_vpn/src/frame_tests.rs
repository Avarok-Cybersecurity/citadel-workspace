use bytes::Bytes;
use proptest::prelude::*;

use crate::frame::*;
use crate::net::IpNet;
use crate::offer::Records;

fn ask(want: Want, records: RecordsChoice) -> Ask {
    Ask {
        want,
        records,
        round: 3,
    }
}

fn grant() -> Grant {
    Grant {
        v4: Some(("10.77.0.9".parse().unwrap(), 16)),
        v6: Some("fd77::1234".parse().unwrap()),
        resolvers: vec!["9.9.9.9".parse().unwrap()],
        routes: vec![IpNet::new("0.0.0.0".parse().unwrap(), 0).unwrap()],
        mtu: 1280,
        round: 0,
        records: Records::Counts,
    }
}

#[test]
fn every_control_kind_round_trips() {
    for frame in [
        Frame::Ask(ask(Want::Everything, RecordsChoice::On)),
        Frame::Ask(ask(Want::ServedNetworks, RecordsChoice::Off)),
        Frame::Grant(grant()),
        Frame::Refuse(RefuseReason::NotForYou),
        Frame::Close(CloseReason::PathTooNarrow),
        Frame::Refuse(RefuseReason::CouldNotCheck),
        Frame::Close(CloseReason::NotForYou),
        Frame::Close(CloseReason::CouldNotCheck),
    ] {
        assert_eq!(Frame::decode(frame.encode()), Ok(frame));
    }
}

/// Reasons are appended, never inserted: an older peer reads every earlier reason by its index.
#[test]
fn the_revocation_reasons_keep_their_wire_indices() {
    let wire = |frame: Frame| frame.encode().to_vec();
    assert_eq!(
        wire(Frame::Refuse(RefuseReason::CouldNotCheck)),
        [KIND_REFUSE, 4, 0, 0, 0]
    );
    assert_eq!(
        wire(Frame::Close(CloseReason::NotForYou)),
        [KIND_CLOSE, 4, 0, 0, 0]
    );
    assert_eq!(
        wire(Frame::Close(CloseReason::CouldNotCheck)),
        [KIND_CLOSE, 5, 0, 0, 0]
    );
    assert_eq!(
        wire(Frame::Close(CloseReason::OverLimit)),
        [KIND_CLOSE, 3, 0, 0, 0]
    );
}

#[test]
fn malformed_frames_are_refused() {
    assert_eq!(Frame::decode(Bytes::new()), Err(FrameError::Empty));
    assert_eq!(
        Frame::decode(Bytes::from_static(&[9])),
        Err(FrameError::UnknownKind(9))
    );
    assert_eq!(
        Frame::decode(Bytes::from_static(&[KIND_FRAGMENT, 0, 1])),
        Err(FrameError::ShortFragment)
    );
    assert_eq!(
        Frame::decode(Bytes::from_static(&[KIND_FRAGMENT, 0, 1, 4])),
        Err(FrameError::FragmentIndex(4))
    );
    assert!(matches!(
        Frame::decode(Bytes::from_static(&[KIND_REFUSE, 200, 0, 0, 0])),
        Err(FrameError::Body(_))
    ));
}

#[test]
fn a_packet_frame_costs_one_byte() {
    let frame = Frame::Packet(Bytes::from_static(&[1, 2, 3]));
    assert_eq!(frame.encode().len(), 4);
}

proptest! {
    #[test]
    fn data_frames_round_trip(
        bytes in proptest::collection::vec(any::<u8>(), 0..1500),
        id in any::<u16>(),
        index in 0u8..MAX_FRAGMENTS,
        last in any::<bool>(),
    ) {
        let bytes = Bytes::from(bytes);
        let packet = Frame::Packet(bytes.clone());
        prop_assert_eq!(Frame::decode(packet.encode()), Ok(packet));
        let fragment = Frame::Fragment { id, index, last, bytes };
        prop_assert_eq!(Frame::decode(fragment.encode()), Ok(fragment));
    }

    #[test]
    fn decoding_anything_never_panics(bytes in proptest::collection::vec(any::<u8>(), 0..64)) {
        let _ = Frame::decode(Bytes::from(bytes));
    }
}
