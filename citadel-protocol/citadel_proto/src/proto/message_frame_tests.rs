//! A message sealed in its own buffer is the packet the copying path makes, byte for byte once
//! opened, for every target, level, cipher and size; and it is sealed in that buffer.

use super::message_room;
use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::outbound_sender::{unbounded, OutboundPacket, OutboundPrimaryStreamSender};
use crate::proto::packet::HdpHeader;
use crate::proto::packet_crafter::ObjectTransmitter;
use crate::proto::remote::Ticket;
use crate::proto::session::UserMessage;
use crate::proto::state_container::VirtualTargetType;
use crate::proto::udp_packet_tests::connected_pair_with;
use crate::proto::validation::aead::validate_custom;
use bytes::{Bytes, BytesMut};
use citadel_crypt::messaging::MessengerLayerOrderedMessage;
use citadel_crypt::ratchets::ratchet_manager::RatchetMessage;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::{
    CryptoParameters, EncryptionAlgorithm, KemAlgorithm, SecBuffer, SecurityLevel,
};
use citadel_types::proto::ObjectId;
use netbeam::time_tracker::TimeTracker;

pub(crate) const SIZES: [usize; 8] = [0, 1, 64, 1150, 4096, 16 * 1024, 64 * 1024, 256 * 1024];

fn targets() -> [VirtualTargetType; 2] {
    [
        VirtualTargetType::LocalGroupServer { session_cid: 7 },
        VirtualTargetType::LocalGroupPeer {
            session_cid: 7,
            peer_cid: 99,
        },
    ]
}

fn pattern(len: usize) -> Vec<u8> {
    (0..len).map(|i| (i * 31 + 7) as u8).collect()
}

/// The packet `sender` sends for a message carrying `payload`.
pub(crate) fn sent(
    sender: &impl Ratchet,
    payload: SecBuffer,
    target: VirtualTargetType,
    level: SecurityLevel,
) -> Bytes {
    let (tx, mut rx) = unbounded();
    let message = RatchetMessage::JustMessage(MessengerLayerOrderedMessage::new(
        5,
        UserMessage {
            ticket: Ticket(42),
            packet: payload,
            target,
            security_level: level,
            refused: false,
        },
    ));
    ObjectTransmitter::transmit_message(
        OutboundPrimaryStreamSender::from(tx),
        ObjectId(77),
        sender.clone(),
        message,
        level,
        3,
        Ticket(42),
        TimeTracker::new(),
        target,
        None,
    )
    .unwrap();
    match rx.try_recv().unwrap() {
        OutboundPacket::Contiguous(packet) => packet.freeze(),
        OutboundPacket::Shared(packet) => packet,
        other => panic!("a message is one contiguous packet, got {other:?}"),
    }
}

/// The header (timestamp cleared: it is the send time) and the opened body.
fn opened(receiver: &impl Ratchet, packet: Bytes) -> (Vec<u8>, Vec<u8>) {
    let mut packet = BytesMut::from(&packet[..]);
    let header = packet.split_to(HDP_HEADER_BYTE_LEN);
    let (parsed, body) = validate_custom(receiver, &header, packet).expect("it opens");
    let mut header = zerocopy::AsBytes::as_bytes(&*parsed).to_vec();
    let at = std::mem::offset_of!(HdpHeader, timestamp);
    header[at..at + 8].fill(0);
    (header, body.to_vec())
}

/// A buffer from [`message_room`], filled with `bytes`.
pub(crate) fn roomy(
    bytes: &[u8],
    target: &VirtualTargetType,
    level: SecurityLevel,
    params: CryptoParameters,
) -> SecBuffer {
    let (head, tail) = message_room(target, level, params, bytes.len());
    let mut buffer = SecBuffer::with_room(head, bytes.len(), tail);
    buffer.as_mut().copy_from_slice(bytes);
    buffer
}

fn every_case(params: CryptoParameters, levels: &[SecurityLevel]) {
    let top = *levels.last().unwrap();
    let (sender, receiver) = connected_pair_with(params, top);
    for level in levels.iter().copied() {
        for target in targets() {
            for len in SIZES {
                let bytes = pattern(len);
                let buffer = roomy(&bytes, &target, level, params);
                let born_at = buffer.as_ref().as_ptr() as usize;
                let in_place = sent(&sender, buffer, target, level);
                let copied = sent(&sender, SecBuffer::from(bytes.clone()), target, level);
                assert_eq!(
                    born_at - in_place.as_ptr() as usize,
                    super::prefix_len() + HDP_HEADER_BYTE_LEN,
                    "sealed in the buffer the payload was written in ({params:?} {level:?} {len})"
                );
                assert_eq!(in_place.len(), copied.len(), "{params:?} {level:?} {len}");
                assert_eq!(
                    opened(&receiver, in_place),
                    opened(&receiver, copied),
                    "{params:?} {level:?} {target:?} {len}"
                );
            }
        }
    }
}

#[test]
fn aes_gcm_messages_sealed_in_place_are_the_copied_packet() {
    every_case(
        KemAlgorithm::MlKem768Fips203 + EncryptionAlgorithm::AES_GCM_256,
        &[
            SecurityLevel::Standard,
            SecurityLevel::Reinforced,
            SecurityLevel::High,
        ],
    );
}

#[test]
fn chacha_messages_sealed_in_place_are_the_copied_packet() {
    every_case(
        KemAlgorithm::MlKem1024Fips203 + EncryptionAlgorithm::ChaCha20Poly_1305,
        &[SecurityLevel::Standard, SecurityLevel::Ultra],
    );
}

#[test]
fn ascon_messages_sealed_in_place_are_the_copied_packet() {
    every_case(
        KemAlgorithm::MlKem768Fips203 + EncryptionAlgorithm::Ascon80pq,
        &[SecurityLevel::Standard],
    );
}

/// The headers alone go in front of the payload: a buffer with any other headroom is copied.
#[test]
fn a_buffer_without_the_exact_room_is_copied_and_still_correct() {
    let params = KemAlgorithm::MlKem768Fips203 + EncryptionAlgorithm::AES_GCM_256;
    let level = SecurityLevel::Standard;
    let (sender, receiver) = connected_pair_with(params, level);
    let target = targets()[0];
    // Past every kept class, so the allocation is exactly the room asked for.
    let bytes = pattern(100 * 1024);
    let (head, tail) = message_room(&target, level, params, bytes.len());
    for (head, tail) in [(head + 1, tail), (head - 1, tail), (head, tail - 1), (0, 0)] {
        let mut buffer = SecBuffer::with_room(head, bytes.len(), tail);
        buffer.as_mut().copy_from_slice(&bytes);
        let born_at = buffer.as_ref().as_ptr() as usize;
        let packet = sent(&sender, buffer, target, level);
        let start = packet.as_ptr() as usize;
        assert!(
            born_at < start || born_at >= start + packet.len(),
            "not sealed in place: {head} {tail} vs {:?}",
            message_room(&target, level, params, bytes.len())
        );
        let (_, body) = opened(&receiver, packet);
        assert!(body.windows(bytes.len()).any(|w| w == &bytes[..]));
    }
}

#[test]
fn the_header_layout_is_the_hdp_header() {
    assert_eq!(HDP_HEADER_BYTE_LEN, std::mem::size_of::<HdpHeader>());
}

#[test]
fn hybrid_messages_sealed_in_place_are_the_copied_packet() {
    every_case(
        KemAlgorithm::MlKem768Fips203
            + EncryptionAlgorithm::MlKemHybrid
            + citadel_types::crypto::SigAlgorithm::MlDsa65,
        &[SecurityLevel::Standard],
    );
}
