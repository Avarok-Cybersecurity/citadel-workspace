//! The bytes an ILM frame becomes between two workspace connectors.
//!
//! Three shapes, and which one a peer receives is decided by ILM, never here:
//!
//! * `WireWrapper::Message` -- the plain data frame: no piggybacked ACK, no
//!   compression. Sent before a peer has advertised, and whenever compression
//!   does not pay and nothing rides along, because it is the smaller frame.
//! * `WireWrapper::ISMAux` -- an Ack or Poll, always followed by the sender's
//!   capability advertisement (see `advertisement`). One without it is refused.
//! * `WireWrapper::MessageV2` -- a data frame with a piggybacked ACK and/or
//!   compressed contents, sent only to a peer that has advertised everything
//!   it uses.

mod advertisement;
mod decode;
mod inbound;
#[cfg(test)]
mod tests;

pub use decode::{decode_notification, DecodeError, Decoded};
pub use inbound::{carried_notification, into_inbound_frame, ArrivedOver};

use super::{InternalMessage, WrappedMessage};
use citadel_internal_service_types::{InternalServicePayload, InternalServiceRequest};
use intersession_layer_messaging::compression::{self, Codec};
use intersession_layer_messaging::{FrameExtensions, OutboundFrame, Payload};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Serialize, Deserialize, Debug)]
pub enum WireWrapper {
    Message {
        source: u64,
        destination: u64,
        message_id: u64,
        contents: Vec<u8>,
    },
    ISMAux {
        signal: Box<InternalMessage>,
    },
    /// Appended, never inserted: bincode tags variants by index, and the
    /// indices are the wire format (`wire/tests/variant_indices.rs`).
    MessageV2 {
        source: u64,
        destination: u64,
        message_id: u64,
        /// `intersession_layer_messaging::Codec` wire id; 0 is uncompressed.
        codec: u8,
        /// Reserved for a shared dictionary. Always 0 until one exists; a
        /// receiver refuses anything else rather than decode it wrongly.
        dict_id: u16,
        piggybacked_ack: Option<u64>,
        contents: Vec<u8>,
    },
}

#[derive(Debug)]
pub enum EncodeError {
    /// ILM handed a data frame whose contents are not an outgoing message, or
    /// extensions that do not belong on its payload. Both are defects in the
    /// caller; the frame is refused rather than guessed at.
    Unencodable(String),
    Compression(compression::CompressionError),
    Serialize(String),
}

impl std::fmt::Display for EncodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EncodeError::Unencodable(reason) => write!(f, "cannot encode frame: {reason}"),
            EncodeError::Compression(err) => write!(f, "cannot compress frame: {err}"),
            EncodeError::Serialize(reason) => write!(f, "cannot serialize frame: {reason}"),
        }
    }
}

fn serialize(wrapper: &WireWrapper) -> Result<Vec<u8>, EncodeError> {
    bincode2::serialize(wrapper).map_err(|err| EncodeError::Serialize(err.to_string()))
}

/// The request that carries `frame` to its peer through the internal service.
pub fn to_request(
    frame: OutboundFrame<WrappedMessage>,
) -> Result<InternalServiceRequest, EncodeError> {
    let OutboundFrame {
        payload,
        extensions,
    } = frame;
    match payload {
        Payload::Message(message) => data_request(message, extensions),
        control => control_request(control, extensions),
    }
}

fn data_request(
    message: WrappedMessage,
    extensions: FrameExtensions<u64>,
) -> Result<InternalServiceRequest, EncodeError> {
    let WrappedMessage {
        source_id,
        destination_id,
        message_id,
        contents,
    } = message;
    let InternalServicePayload::Request(InternalServiceRequest::Message {
        request_id,
        message: raw,
        cid,
        peer_cid,
        security_level,
    }) = contents
    else {
        return Err(EncodeError::Unencodable(format!(
            "data frame {message_id} for {destination_id} is not an outgoing message"
        )));
    };
    let wrapper = match extensions {
        FrameExtensions::None => WireWrapper::Message {
            source: source_id.cid,
            destination: destination_id.cid,
            message_id,
            contents: raw,
        },
        FrameExtensions::Negotiated {
            piggybacked_ack,
            compression,
        } => {
            // The one policy table decides, on the real size of the bytes.
            let encoded = match compression {
                Some(plan) => compression::encode(Some(plan.hint), plan.codecs, raw)
                    .map_err(EncodeError::Compression)?,
                None => compression::Encoded {
                    codec: Codec::Identity,
                    bytes: raw,
                },
            };
            if encoded.codec == Codec::Identity && piggybacked_ack.is_none() {
                // Compression did not pay and nothing else rides along: the
                // plain frame is smaller and says exactly the same thing.
                WireWrapper::Message {
                    source: source_id.cid,
                    destination: destination_id.cid,
                    message_id,
                    contents: encoded.bytes,
                }
            } else {
                WireWrapper::MessageV2 {
                    source: source_id.cid,
                    destination: destination_id.cid,
                    message_id,
                    codec: encoded.codec.to_wire(),
                    dict_id: 0,
                    piggybacked_ack,
                    contents: encoded.bytes,
                }
            }
        }
        FrameExtensions::Advertise(_) | FrameExtensions::AdvertiseAndSkip { .. } => {
            return Err(EncodeError::Unencodable(format!(
                "data frame {message_id} carries an advertisement; only Ack and Poll may"
            )))
        }
    };
    Ok(InternalServiceRequest::Message {
        request_id,
        message: serialize(&wrapper)?,
        cid,
        peer_cid,
        security_level,
    })
}

fn control_request(
    control: InternalMessage,
    extensions: FrameExtensions<u64>,
) -> Result<InternalServiceRequest, EncodeError> {
    // The wire names accounts; the devices are the links'.
    let cid = control.source_id().cid;
    let peer_cid = control.destination_id().cid;
    let (capabilities, expired_through) = match extensions {
        FrameExtensions::Advertise(capabilities) => (capabilities, None),
        FrameExtensions::AdvertiseAndSkip {
            capabilities,
            expired_through,
        } => {
            if !matches!(control, InternalMessage::Poll { .. }) {
                return Err(EncodeError::Unencodable(
                    "an expiry notice rides only on a Poll".to_string(),
                ));
            }
            (capabilities, Some(expired_through))
        }
        // A peer refuses an Ack or Poll that does not advertise, so one is
        // never sent: an ILM configured to advertise nothing is a defect.
        FrameExtensions::None => {
            return Err(EncodeError::Unencodable(
                "an Ack or Poll carries no capability advertisement".to_string(),
            ))
        }
        FrameExtensions::Negotiated { .. } => {
            return Err(EncodeError::Unencodable(
                "an Ack or Poll carries data-frame extensions".to_string(),
            ))
        }
    };
    let mut bytes = serialize(&WireWrapper::ISMAux {
        signal: Box::new(control),
    })?;
    advertisement::append(&mut bytes, capabilities, expired_through);
    Ok(InternalServiceRequest::Message {
        request_id: Uuid::new_v4(),
        message: bytes,
        cid,
        peer_cid: Some(peer_cid),
        security_level: Default::default(),
    })
}
