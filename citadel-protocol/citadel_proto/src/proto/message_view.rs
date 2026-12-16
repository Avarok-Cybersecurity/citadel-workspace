//! The receive side of the single-allocation message path: a user message's payload is handed to
//! the application as a view of the frame it was read and decrypted in, not copied out of it.
//!
//! A decrypted message frame is `[envelope prefix | payload | envelope suffix | ...]` (see
//! [`super::message_frame`]). The prefix has a fixed layout for a plain message, so the payload's
//! place is read from it, the suffix is decoded where it lies, and the payload is split off the
//! frame: the frame's allocation, shared by reference, becomes the payload's [`SecBuffer`], which
//! locks it while held and wipes the payload's bytes (and the suffix and seal after them) when it
//! drops. Any other envelope (a message riding a rekey, a file transfer's group header) is decoded
//! as before.
//!
//! What is accepted is exactly what the decoding path accepts: the same fields, decoded with the
//! same bounded options, which allow trailing bytes.

use crate::proto::remote::Ticket;
use crate::proto::session::UserMessage;
use crate::proto::state_container::VirtualTargetType;
use crate::proto::validation::group::GroupHeader;
use bytes::BytesMut;
use citadel_crypt::messaging::MessengerLayerOrderedMessage;
use citadel_crypt::ratchets::ratchet_manager::RatchetMessage;
use citadel_types::crypto::{SecBuffer, SecurityLevel};
use citadel_types::proto::ObjectId;

/// A plain message's envelope prefix: the group header's and ratchet message's variant tags, the
/// ordering id, the ticket, and the payload's length.
type Prefix = (u32, u32, u64, Ticket, u64);
/// What follows the payload: the target, the level and the object id.
type Suffix = (VirtualTargetType, SecurityLevel, ObjectId);

/// The variant tags a plain message's prefix begins with, as the sending side writes them.
fn message_tags() -> (u32, u32) {
    static TAGS: std::sync::LazyLock<(u32, u32)> = std::sync::LazyLock::new(|| {
        let prefix = super::message_frame::reference_prefix();
        let (group, ratchet, ..): Prefix =
            citadel_io::decode::deserialize(prefix).expect("the reference prefix decodes");
        (group, ratchet)
    });
    *TAGS
}

/// The group header in `payload`, a plain message's payload left in place as a view of it.
pub(crate) fn take_group_header(payload: BytesMut) -> Option<GroupHeader> {
    match take_message(payload) {
        Ok(header) => Some(header),
        Err(payload) => crate::proto::validation::group::validate_header(&payload),
    }
}

/// A plain message, decoded around its payload, or the frame back when it is not one.
fn take_message(mut payload: BytesMut) -> Result<GroupHeader, BytesMut> {
    let prefix_len = super::message_frame::prefix_len();
    let Some((group, ratchet, id, ticket, len)) = payload
        .get(..prefix_len)
        .and_then(|prefix| citadel_io::decode::deserialize::<Prefix>(prefix).ok())
    else {
        return Err(payload);
    };
    let Some(end) = usize::try_from(len)
        .ok()
        .and_then(|len| prefix_len.checked_add(len))
        .filter(|end| *end <= payload.len())
    else {
        return Err(payload);
    };
    if (group, ratchet) != message_tags() {
        return Err(payload);
    }
    let Ok((target, security_level, object_id)) =
        citadel_io::decode::deserialize::<Suffix>(&payload[end..])
    else {
        return Err(payload);
    };
    let mut view = payload.split_off(prefix_len);
    view.truncate(end - prefix_len);
    let message = UserMessage {
        ticket,
        packet: SecBuffer::from_received(view),
        target,
        security_level,
        refused: false,
    };
    Ok(GroupHeader::Ratchet(
        RatchetMessage::JustMessage(MessengerLayerOrderedMessage::new(id, message)),
        object_id,
    ))
}

#[cfg(test)]
#[path = "message_view_tests.rs"]
mod tests;
