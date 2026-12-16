//! A received plain message is decoded exactly as the decoding path decodes it, with its payload
//! left in the frame; anything else is decoded by that path.

use super::take_message;
use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::message_frame::tests::{roomy, sent, SIZES};
use crate::proto::state_container::VirtualTargetType;
use crate::proto::udp_packet_tests::connected_pair_with;
use crate::proto::validation::aead::validate_custom;
use crate::proto::validation::group::{validate_header, GroupHeader};
use bytes::{Bytes, BytesMut};
use citadel_crypt::ratchets::ratchet_manager::RatchetMessage;
use citadel_types::crypto::{EncryptionAlgorithm, KemAlgorithm, SecurityLevel};
use citadel_user::serialization::SyncIO;

fn decrypted(receiver: &impl citadel_crypt::ratchets::Ratchet, packet: Bytes) -> BytesMut {
    let mut packet = BytesMut::from(&packet[..]);
    let header = packet.split_to(HDP_HEADER_BYTE_LEN);
    validate_custom(receiver, &header, packet)
        .expect("it opens")
        .1
}

fn fields(header: GroupHeader) -> Vec<u8> {
    header.serialize_to_vector().unwrap()
}

#[test]
fn a_plain_message_is_decoded_as_before_with_its_payload_in_the_frame() {
    let params = KemAlgorithm::MlKem768Fips203 + EncryptionAlgorithm::AES_GCM_256;
    let level = SecurityLevel::Standard;
    let (sender, receiver) = connected_pair_with(params, level);
    for target in [
        VirtualTargetType::LocalGroupServer { session_cid: 7 },
        VirtualTargetType::LocalGroupPeer {
            session_cid: 7,
            peer_cid: 9,
        },
    ] {
        for len in SIZES {
            let bytes: Vec<u8> = (0..len).map(|i| i as u8).collect();
            let packet = sent(
                &sender,
                roomy(&bytes, &target, level, params),
                target,
                level,
            );
            let frame = decrypted(&receiver, packet);
            let expected = validate_header(&frame).expect("the decoding path reads it");
            let frame_at = frame.as_ptr() as usize;
            let frame_end = frame_at + frame.capacity();
            let viewed = take_message(frame).expect("a plain message");
            let GroupHeader::Ratchet(RatchetMessage::JustMessage(ordered), _) = &viewed else {
                panic!("a plain message");
            };
            let payload = ordered.message.packet.as_ref();
            assert_eq!(payload, &bytes[..]);
            let at = payload.as_ptr() as usize;
            if len > 0 {
                assert!(
                    at > frame_at && at < frame_end,
                    "the payload is a view of the frame"
                );
            }
            assert_eq!(fields(viewed), fields(expected), "{target:?} {len}");
        }
    }
}

#[test]
fn what_is_not_a_plain_message_goes_to_the_decoding_path() {
    let truncate = GroupHeader::Ratchet(
        RatchetMessage::Truncate(3),
        citadel_types::proto::ObjectId(0),
    );
    let frame = BytesMut::from(&truncate.serialize_to_vector().unwrap()[..]);
    assert!(take_message(frame).is_err());
    assert!(take_message(BytesMut::from(&[1u8, 0, 0][..])).is_err());
    let mut lying = BytesMut::from(super::super::message_frame::reference_prefix());
    lying[32..40].copy_from_slice(&u64::MAX.to_le_bytes());
    assert!(
        take_message(lying).is_err(),
        "a length past the frame is refused"
    );
}
