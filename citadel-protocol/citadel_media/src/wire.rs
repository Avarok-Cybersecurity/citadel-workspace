//! Single source of truth for the media datagram byte layout.
//!
//! Fragment header (22 bytes, big-endian):
//! `[0] version=2 | [1] msg_type | [2..4] epoch u16 | [4] track | [5] kind<<4 | flags |
//!  [6..10] frame_sequence u32 | [10..14] timestamp u32 | [14..18] total_len u32 |
//!  [18..20] frag_index u16 | [20..22] frag_count u16`
//!
//! The epoch is the sender's run (`crate::epoch`); the sequence counts within it.
//!
//! Control message: `[0] version=2 | [1] msg_type=1 | [2..] TLV body`.
use crate::error::MediaError;
use crate::frame::{FrameFlags, FrameHeader, TrackId, TrackKind};

pub const WIRE_VERSION: u8 = 2;
pub const FRAGMENT_HEADER_LEN: usize = 22;
pub const CONTROL_HEADER_LEN: usize = 2;

pub const MSG_TYPE_FRAGMENT: u8 = 0;
pub const MSG_TYPE_CONTROL: u8 = 1;

/// Decoded fragment header; `frame` carries the per-frame metadata.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FragmentHeader {
    /// The sender's epoch: which run of it this fragment belongs to.
    pub epoch: u16,
    pub frame: FrameHeader,
    pub total_len: u32,
    pub frag_index: u16,
    pub frag_count: u16,
}

impl FragmentHeader {
    pub fn encode(&self) -> [u8; FRAGMENT_HEADER_LEN] {
        let mut out = [0u8; FRAGMENT_HEADER_LEN];
        out[0] = WIRE_VERSION;
        out[1] = MSG_TYPE_FRAGMENT;
        out[2..4].copy_from_slice(&self.epoch.to_be_bytes());
        out[4] = self.frame.track.0;
        out[5] = (self.frame.kind.as_u8() << 4) | (self.frame.flags.bits() & 0x0F);
        out[6..10].copy_from_slice(&self.frame.sequence.to_be_bytes());
        out[10..14].copy_from_slice(&self.frame.timestamp.to_be_bytes());
        out[14..18].copy_from_slice(&self.total_len.to_be_bytes());
        out[18..20].copy_from_slice(&self.frag_index.to_be_bytes());
        out[20..22].copy_from_slice(&self.frag_count.to_be_bytes());
        out
    }

    /// Decodes a fragment header. The caller must already have checked version and msg_type.
    pub fn decode(bytes: &[u8]) -> Result<Self, MediaError> {
        if bytes.len() < FRAGMENT_HEADER_LEN {
            return Err(MediaError::HeaderTooShort {
                len: bytes.len(),
                need: FRAGMENT_HEADER_LEN,
            });
        }
        let be16 = |at: usize| u16::from_be_bytes([bytes[at], bytes[at + 1]]);
        let be32 = |at: usize| {
            u32::from_be_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
        };
        let kind = TrackKind::from_u8(bytes[5] >> 4)?;
        let flags = FrameFlags::from_bits(bytes[5] & 0x0F)?;
        let frag_index = be16(18);
        let frag_count = be16(20);
        if frag_count == 0 {
            return Err(MediaError::FragmentCountZero);
        }
        if frag_index >= frag_count {
            return Err(MediaError::FragmentIndexOutOfRange {
                index: frag_index,
                count: frag_count,
            });
        }
        Ok(Self {
            epoch: be16(2),
            frame: FrameHeader {
                track: TrackId(bytes[4]),
                kind,
                sequence: be32(6),
                timestamp: be32(10),
                flags,
            },
            total_len: be32(14),
            frag_index,
            frag_count,
        })
    }
}

/// A parsed datagram borrowing its payload from the input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WireMessage<'a> {
    Fragment {
        header: FragmentHeader,
        payload: &'a [u8],
    },
    Control(&'a [u8]),
}

/// Parses a datagram: validates version, message type and header structure.
pub fn parse(datagram: &[u8]) -> Result<WireMessage<'_>, MediaError> {
    if datagram.len() < CONTROL_HEADER_LEN {
        return Err(MediaError::HeaderTooShort {
            len: datagram.len(),
            need: CONTROL_HEADER_LEN,
        });
    }
    if datagram[0] != WIRE_VERSION {
        return Err(MediaError::UnsupportedVersion(datagram[0]));
    }
    match datagram[1] {
        MSG_TYPE_FRAGMENT => {
            let header = FragmentHeader::decode(datagram)?;
            Ok(WireMessage::Fragment {
                header,
                payload: &datagram[FRAGMENT_HEADER_LEN..],
            })
        }
        MSG_TYPE_CONTROL => Ok(WireMessage::Control(&datagram[CONTROL_HEADER_LEN..])),
        other => Err(MediaError::UnknownMessageType(other)),
    }
}

/// Builds a control datagram: version + msg_type prefix followed by the TLV body.
pub fn encode_control(body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(CONTROL_HEADER_LEN + body.len());
    out.push(WIRE_VERSION);
    out.push(MSG_TYPE_CONTROL);
    out.extend_from_slice(body);
    out
}
