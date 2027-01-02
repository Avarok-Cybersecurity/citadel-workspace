//! The VPN frame: the payload of a datagram tagged `UDP_CMD_AUX_VPN` (docs/plans/vpn/
//! 04-data-path.md §4.4). The first byte is the kind. A packet and a fragment are raw bytes, on the
//! hot path; the three open messages (ask, grant, refuse) and close are bincode bodies.

use bytes::{BufMut, Bytes, BytesMut};
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use crate::net::IpNet;
use crate::offer::Records;

pub const KIND_PACKET: u8 = 0;
pub const KIND_FRAGMENT: u8 = 1;
pub const KIND_ASK: u8 = 2;
pub const KIND_GRANT: u8 = 3;
pub const KIND_REFUSE: u8 = 4;
pub const KIND_CLOSE: u8 = 5;

/// A packet is split into at most this many fragments (§4.5).
pub const MAX_FRAGMENTS: u8 = 4;
/// What a fragment adds before its bytes: kind, packet id, index and last flag.
pub const FRAGMENT_HEADER_LEN: usize = 4;
const LAST_FLAG: u8 = 0x80;

/// What a client asks for.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Want {
    Everything,
    /// Only the networks the server serves.
    ServedNetworks,
}

/// Whether a member's connections are to be recorded (docs/plans/vpn/19-connection-records.md
/// §19.3): its own choice, which comes before the exit's setting.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RecordsChoice {
    ServerSetting,
    On,
    Off,
}

/// A client's `ask`, sent again every twenty seconds while its tunnel is open.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Ask {
    pub want: Want,
    pub records: RecordsChoice,
    /// Rises each time the choice changes, and comes back in the grant: neither side takes a
    /// datagram that arrives late for the newest.
    pub round: u64,
}

/// What the exit grants: the client's addresses, the resolvers, the routes and the MTU.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Grant {
    /// The client's v4 address and the pool's prefix length.
    pub v4: Option<(Ipv4Addr, u8)>,
    /// The server's /64 followed by the client's account id (07 §7.3).
    pub v6: Option<Ipv6Addr>,
    pub resolvers: Vec<IpAddr>,
    /// What the client may route through the tunnel.
    pub routes: Vec<IpNet>,
    pub mtu: u16,
    /// The `ask` it answers.
    pub round: u64,
    /// What the exit keeps of this client while the grant holds.
    pub records: Records,
}

impl Grant {
    /// Whether the machine is set up alike for both: they differ at most in what is recorded.
    pub fn same_network(&self, other: &Self) -> bool {
        let alike = Self {
            round: other.round,
            records: other.records,
            ..self.clone()
        };
        alike == *other
    }
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum RefuseReason {
    NotOffered,
    NotForYou,
    OverLimit,
    Closing,
    /// The exit could not learn whether the account may use VPN (07 §7.10).
    CouldNotCheck,
    /// The exit's own tunnel is through the account that asks, or both asked at once (07 §7.12).
    WouldLoop,
    /// The account's connections would be recorded, and the exit cannot write them (19 §19.8).
    CannotRecord,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum CloseReason {
    /// The person turned the VPN off.
    Stopped,
    /// The server stopped offering, or its role went `off`.
    NoLongerOffered,
    /// The path's datagram budget cannot carry a packet in four fragments.
    PathTooNarrow,
    OverLimit,
    /// The account no longer holds the permission the exit serves it under (07 §7.10).
    NotForYou,
    /// The exit's last answer about the account went stale without a new one (07 §7.10).
    CouldNotCheck,
    /// The account's connections are recorded, and the exit cannot write them (19 §19.8).
    CannotRecord,
    /// The exit records by default from now on those who follow its setting: whoever is asks again,
    /// and hears what it keeps before anything is recorded (19 §19.4).
    RecordsChanged,
}

/// One VPN frame.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Frame {
    Packet(Bytes),
    Fragment {
        id: u16,
        index: u8,
        last: bool,
        bytes: Bytes,
    },
    Ask(Ask),
    Grant(Grant),
    Refuse(RefuseReason),
    Close(CloseReason),
}

/// Why a frame could not be read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FrameError {
    Empty,
    UnknownKind(u8),
    ShortFragment,
    FragmentIndex(u8),
    Body(String),
}

fn body<T: serde::de::DeserializeOwned>(frame: &[u8]) -> Result<T, FrameError> {
    crate::codec::decode_bounded(&frame[1..]).map_err(FrameError::Body)
}

fn with_body<T: Serialize>(kind: u8, body: &T) -> Bytes {
    let mut out = vec![kind];
    out.extend(bincode::serialize(body).expect("a frame body always serializes"));
    Bytes::from(out)
}

impl Frame {
    pub fn encode(&self) -> Bytes {
        match self {
            Frame::Packet(bytes) => {
                let mut out = BytesMut::with_capacity(1 + bytes.len());
                out.put_u8(KIND_PACKET);
                out.put_slice(bytes);
                out.freeze()
            }
            Frame::Fragment {
                id,
                index,
                last,
                bytes,
            } => {
                let mut out = BytesMut::with_capacity(FRAGMENT_HEADER_LEN + bytes.len());
                out.put_u8(KIND_FRAGMENT);
                out.put_u16(*id);
                out.put_u8(index | if *last { LAST_FLAG } else { 0 });
                out.put_slice(bytes);
                out.freeze()
            }
            Frame::Ask(ask) => with_body(KIND_ASK, ask),
            Frame::Grant(grant) => with_body(KIND_GRANT, grant),
            Frame::Refuse(reason) => with_body(KIND_REFUSE, reason),
            Frame::Close(reason) => with_body(KIND_CLOSE, reason),
        }
    }

    /// Reads one frame without copying a packet's or a fragment's bytes.
    pub fn decode(frame: Bytes) -> Result<Frame, FrameError> {
        let kind = *frame.first().ok_or(FrameError::Empty)?;
        Ok(match kind {
            KIND_PACKET => Frame::Packet(frame.slice(1..)),
            KIND_FRAGMENT => {
                if frame.len() < FRAGMENT_HEADER_LEN {
                    return Err(FrameError::ShortFragment);
                }
                let id = u16::from_be_bytes([frame[1], frame[2]]);
                let index = frame[3] & !LAST_FLAG;
                if index >= MAX_FRAGMENTS {
                    return Err(FrameError::FragmentIndex(index));
                }
                Frame::Fragment {
                    id,
                    index,
                    last: frame[3] & LAST_FLAG != 0,
                    bytes: frame.slice(FRAGMENT_HEADER_LEN..),
                }
            }
            KIND_ASK => Frame::Ask(body(&frame)?),
            KIND_GRANT => Frame::Grant(body(&frame)?),
            KIND_REFUSE => Frame::Refuse(body(&frame)?),
            KIND_CLOSE => Frame::Close(body(&frame)?),
            other => return Err(FrameError::UnknownKind(other)),
        })
    }
}
