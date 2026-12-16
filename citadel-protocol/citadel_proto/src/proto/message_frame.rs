//! The single-allocation message path: a user message whose payload buffer has headroom and
//! tailroom is framed and sealed in that buffer, so its bytes are never copied between the
//! application and the stream's writer.
//!
//! On the wire a message is `[HDP header | envelope prefix | payload | envelope suffix | seal]`,
//! where the envelope is the bincode form of
//! `GroupHeader::Ratchet(RatchetMessage::JustMessage(MessengerLayerOrderedMessage { id,
//! UserMessage { ticket, packet, target, security_level } }), object_id)`. The payload is
//! `packet`'s bytes; everything bincode writes before them (variant tags, id, ticket, length) is
//! the prefix, and everything after (target, level, object id) the suffix. Both are taken from a
//! serialization of the same envelope with an empty payload, so the bytes are exactly those the
//! copying path writes ([`super::packet_crafter::group::craft_group_header_plaintext`]): no wire
//! format changes, and older peers read them as before.
//!
//! The headroom a buffer needs is [`message_room`]'s. A buffer without enough room, a message
//! riding a rekey (`AliceToBob`, whose envelope puts key material before the payload), or a
//! level whose seal outgrows the tailroom goes the copying path: one copy, into a new packet.

use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::proto::packet::HdpHeader;
use crate::proto::session::UserMessage;
use crate::proto::state_container::VirtualTargetType;
use crate::proto::validation::group::GroupHeader;
use bytes::{BufMut, BytesMut};
use citadel_crypt::messaging::MessengerLayerOrderedMessage;
use citadel_crypt::ratchets::entropy_bank::TRANSIENT_ID_LEN;
use citadel_crypt::ratchets::ratchet_manager::RatchetMessage;
use citadel_crypt::ratchets::Ratchet;
use citadel_pqcrypto::{EncryptionAlgorithmExt, ANTI_REPLAY_PID_LEN};
use citadel_types::crypto::{CryptoParameters, SealFrame, SecBuffer, SecurityLevel};
use citadel_types::proto::ObjectId;
use zerocopy::AsBytes;

/// Bytes of the envelope's payload length field (bincode's fixed-width `u64`).
const LEN_FIELD: usize = 8;
/// The most envelope bytes around a payload: the prefix and suffix of any target, with margin.
const ENVELOPE_SCRATCH: usize = 256;

/// The envelope's bytes for a message whose payload is empty, and where its length field is.
struct Envelope {
    bytes: [u8; ENVELOPE_SCRATCH],
    len: usize,
    /// Where the length field begins: the prefix is `bytes[..len_at]`.
    len_at: usize,
}

impl Envelope {
    /// Serializes `header`, whose payload is empty, as the copying path would.
    fn of(header: &GroupHeader, suffix_len: usize) -> Option<Self> {
        let mut bytes = [0u8; ENVELOPE_SCRATCH];
        let mut writer = &mut bytes[..];
        bincode::serialize_into(&mut writer, header).ok()?;
        let len = ENVELOPE_SCRATCH - writer.len();
        let len_at = len.checked_sub(suffix_len + LEN_FIELD)?;
        // The empty payload's length field, where the suffix length says it is: a layout that
        // differs (a future field order) refuses the in-place path rather than mis-frame.
        (bytes[len_at..len_at + LEN_FIELD] == [0u8; LEN_FIELD]).then_some(Self {
            bytes,
            len,
            len_at,
        })
    }

    fn prefix(&self) -> &[u8] {
        &self.bytes[..self.len_at]
    }

    fn suffix(&self) -> &[u8] {
        &self.bytes[self.len_at + LEN_FIELD..self.len]
    }
}

/// Bytes the envelope writes after a payload for `target` at `level`.
fn suffix_len(target: &VirtualTargetType, level: SecurityLevel) -> Option<usize> {
    bincode::serialized_size(&(target, level, ObjectId(0)))
        .ok()
        .map(|len| len as usize)
}

/// Bytes the envelope writes before a payload: the same for every message.
pub(crate) fn prefix_len() -> usize {
    reference_prefix().len()
}

/// The envelope prefix of a message with id 0 and ticket 0, length field included.
pub(crate) fn reference_prefix() -> &'static [u8] {
    static PREFIX: std::sync::LazyLock<Vec<u8>> = std::sync::LazyLock::new(|| {
        let target = VirtualTargetType::LocalGroupServer { session_cid: 0 };
        let level = SecurityLevel::Standard;
        let message = GroupHeader::Ratchet(
            RatchetMessage::JustMessage(MessengerLayerOrderedMessage::new(
                0,
                UserMessage {
                    ticket: Default::default(),
                    packet: SecBuffer::empty(),
                    target,
                    security_level: level,
                    refused: false,
                },
            )),
            ObjectId(0),
        );
        let suffix = suffix_len(&target, level).expect("a target serializes");
        let envelope = Envelope::of(&message, suffix)
            .expect("the envelope has a length field before its suffix");
        envelope.bytes[..envelope.len_at + LEN_FIELD].to_vec()
    });
    &PREFIX
}

/// The headroom and tailroom a `payload_len`-byte message to `target` needs to be framed and
/// sealed in its own buffer, as [`frame_in_place`] requires them: the headroom exactly: the HDP header and envelope prefix before it, the envelope suffix
/// and every layer's seal after it.
pub fn message_room(
    target: &VirtualTargetType,
    level: SecurityLevel,
    params: CryptoParameters,
    payload_len: usize,
) -> (usize, usize) {
    let suffix = suffix_len(target, level).unwrap_or(0);
    let body = prefix_len() + payload_len + suffix;
    let mut sealed = body;
    for _ in 0..=level.value() {
        sealed = params.encryption_algorithm.max_ciphertext_len(
            sealed + ANTI_REPLAY_PID_LEN,
            params.kem_algorithm,
            params.sig_algorithm,
        ) + TRANSIENT_ID_LEN;
    }
    (HDP_HEADER_BYTE_LEN + prefix_len(), sealed - body + suffix)
}

/// Frames `message` in its payload's own buffer, ready to be sealed there by `ratchet` at
/// `level`, or hands it back when it cannot be (see the module documentation).
pub(crate) fn frame_in_place<R: Ratchet>(
    message: RatchetMessage<MessengerLayerOrderedMessage<UserMessage>>,
    header: &HdpHeader,
    object_id: ObjectId,
    ratchet: &R,
    level: SecurityLevel,
) -> Result<SealFrame, Box<RatchetMessage<MessengerLayerOrderedMessage<UserMessage>>>> {
    let RatchetMessage::JustMessage(mut ordered) = message else {
        return Err(Box::new(message));
    };
    let payload = std::mem::replace(&mut ordered.message.packet, SecBuffer::empty());
    let restore = |mut ordered: MessengerLayerOrderedMessage<UserMessage>, payload| {
        ordered.message.packet = payload;
        Box::new(RatchetMessage::JustMessage(ordered))
    };
    let Some(suffix) = suffix_len(&ordered.message.target, ordered.message.security_level) else {
        return Err(restore(ordered, payload));
    };
    let envelope = GroupHeader::Ratchet(RatchetMessage::JustMessage(ordered), object_id);
    let framed = Envelope::of(&envelope, suffix);
    let GroupHeader::Ratchet(RatchetMessage::JustMessage(ordered), _) = envelope else {
        unreachable!("the envelope was built as a message just above")
    };
    let Some(envelope) = framed else {
        return Err(restore(ordered, payload));
    };
    let prefix = HDP_HEADER_BYTE_LEN + envelope.prefix().len() + LEN_FIELD;
    let body = prefix - HDP_HEADER_BYTE_LEN + payload.len() + suffix;
    let Ok(sealed_len) = ratchet.protected_packet_capacity(Some(level), HDP_HEADER_BYTE_LEN, body)
    else {
        return Err(restore(ordered, payload));
    };
    // Exactly the headroom the header and prefix take: the sealed packet must begin at the
    // allocation's first byte, which is what the buffer's lock and pool slot are kept by.
    let fits = payload.headroom() == prefix
        && payload.tailroom() >= suffix + sealed_len - (HDP_HEADER_BYTE_LEN + body);
    if !fits {
        return Err(restore(ordered, payload));
    }
    let payload_len = payload.len() as u64;
    let mut frame = payload.into_frame();
    let buf = frame.buffer_mut();
    write_prefix(buf, header, envelope.prefix(), payload_len);
    buf.put_slice(envelope.suffix());
    Ok(frame)
}

/// Writes `[header | envelope prefix | payload length]` into the headroom, which ends where the
/// payload begins.
fn write_prefix(buf: &mut BytesMut, header: &HdpHeader, prefix: &[u8], payload_len: u64) {
    let (hdp, rest) = buf.split_at_mut(HDP_HEADER_BYTE_LEN);
    hdp.copy_from_slice(header.as_bytes());
    let (envelope, rest) = rest.split_at_mut(prefix.len());
    envelope.copy_from_slice(prefix);
    rest[..LEN_FIELD].copy_from_slice(&payload_len.to_le_bytes());
}

#[cfg(test)]
#[path = "message_frame_tests.rs"]
pub(crate) mod tests;
