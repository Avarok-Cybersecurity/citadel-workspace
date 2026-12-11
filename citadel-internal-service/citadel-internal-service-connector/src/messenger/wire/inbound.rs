//! A peer's decoded frame as the frame ILM consumes: the agent feeds its
//! hosted ILM from `MessageNotification`s through this one construction.

use super::Decoded;
use crate::messenger::{InternalMessage, PeerAddress, WrappedMessage};
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceResponse, MessageNotification,
};
use citadel_user::device_cert::DeviceId;
use intersession_layer_messaging::{CapabilityEvidence, InboundFrame};

/// Where a frame arrived: the device of the peer's link it came over, and this ILM's own
/// address. The wire names accounts only, so these name the conversation (`peer_address`).
#[derive(Copy, Clone, Debug)]
pub struct ArrivedOver {
    pub sender_device: DeviceId,
    pub local: PeerAddress,
}

impl ArrivedOver {
    fn sender(&self, wire: PeerAddress) -> PeerAddress {
        wire.on_device(self.sender_device)
    }

    fn addressed(&self, payload: InternalMessage) -> InternalMessage {
        match payload {
            InternalMessage::Ack {
                from_id,
                message_id,
                ..
            } => InternalMessage::Ack {
                from_id: self.sender(from_id),
                to_id: self.local,
                message_id,
            },
            InternalMessage::Poll {
                from_id,
                last_received_from_peer,
                ..
            } => InternalMessage::Poll {
                from_id: self.sender(from_id),
                to_id: self.local,
                last_received_from_peer,
            },
            InternalMessage::Message(mut message) => {
                message.source_id = self.sender(message.source_id);
                message.destination_id = self.local;
                InternalMessage::Message(message)
            }
        }
    }
}

/// The frame for ILM. A data frame carries `notification` with its bytes
/// replaced by the frame's (decompressed) contents: exactly what the sending
/// application handed over, under the session and peer the agent reported.
pub fn into_inbound_frame(
    decoded: Decoded,
    mut notification: MessageNotification,
    over: ArrivedOver,
) -> InboundFrame<WrappedMessage> {
    match decoded {
        Decoded::Control {
            signal,
            evidence,
            expired_through,
        } => InboundFrame {
            payload: over.addressed(*signal),
            evidence,
            piggybacked_ack: None,
            expired_through,
        },
        Decoded::Data {
            contents,
            source,
            destination,
            message_id,
            piggybacked_ack,
        } => {
            notification.message = contents;
            InboundFrame {
                payload: over.addressed(InternalMessage::Message(WrappedMessage {
                    source_id: PeerAddress::first_device(source),
                    destination_id: PeerAddress::first_device(destination),
                    message_id,
                    contents: InternalServicePayload::Response(
                        InternalServiceResponse::MessageNotification(notification),
                    ),
                })),
                evidence: CapabilityEvidence::Silent,
                piggybacked_ack,
                expired_through: None,
            }
        }
    }
}

/// The application's message a data frame carries, if it is one.
pub fn carried_notification(frame: &InboundFrame<WrappedMessage>) -> Option<&MessageNotification> {
    match &frame.payload {
        InternalMessage::Message(WrappedMessage {
            contents:
                InternalServicePayload::Response(InternalServiceResponse::MessageNotification(n)),
            ..
        }) => Some(n),
        _ => None,
    }
}
