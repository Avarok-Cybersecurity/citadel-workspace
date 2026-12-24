//! The messages between the agent and the helper (06 §6.1, 11 §11.3): one typed format with a
//! version, length-prefixed, read strictly and with a bound. Nothing here is a path, a command,
//! an interface name chosen by the caller, or free text.

use citadel_vpn::codec::{decode_strict, MAX_DECODE_BYTES};
use citadel_vpn::Plan;
use serde::{Deserialize, Serialize};
use std::net::IpAddr;

/// The version the two greet each other with. A helper that differs refuses with `Update`.
pub const HELPER_PROTOCOL: u16 = 1;
/// The most addresses the agent may keep reachable outside the tunnel.
pub const MAX_CARRIERS: usize = 32;
/// The longest the helper holds the blocking rules with no agent (12.3: never blocked for ever).
pub const MAX_HOLD_SECS: u32 = 24 * 60 * 60;
/// The bytes of the length prefix in front of every message.
pub const PREFIX: usize = 4;

/// What the agent asks.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Request {
    Hello {
        protocol: u16,
    },
    Apply(Apply),
    /// The person turned the VPN off: undo everything.
    Stop,
}

/// A Plan, and what the helper needs beside it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Apply {
    pub plan: Plan,
    /// The agent's own servers and relays: reachable outside the tunnel while the rules hold
    /// (06 §6.4, §6.5). Applying the same Plan again with new carriers changes only these.
    pub carriers: Vec<IpAddr>,
    /// How long the rules hold after the agent goes without a stop, when the Plan says hold.
    pub hold_limit_secs: u32,
}

/// What the helper answers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Response {
    Welcome {
        protocol: u16,
    },
    /// The helper speaks another version: "Update VPN support".
    Update {
        helper: u16,
    },
    /// The Plan is in force. The device's descriptor travels with this message.
    Applied {
        device: String,
    },
    Stopped,
    Refused(Refusal),
    Notice(Notice),
}

/// Why a request was refused. Each has its own test in the helper.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Refusal {
    /// A request before `Hello`, or a second `Hello`.
    NotGreeted,
    /// The Plan broke one of its rules (`citadel_vpn::PlanError`, by name).
    Plan(String),
    /// This helper changes a client's machine; an exit's Plan is not its to apply.
    Role,
    Carriers,
    HoldLimit,
    /// Another agent already holds the tunnel.
    Busy,
    /// A step failed at the OS; everything taken was undone.
    Failed {
        step: u16,
    },
}

/// What the helper tells the agent unasked.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Notice {
    /// The default route moved: rebind the sockets (06 §6.7).
    DefaultRouteChanged,
}

/// Why a frame could not be read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FrameError {
    TooLong(u32),
    Decode(String),
}

/// The message with its length prefix.
pub fn encode<T: Serialize>(message: &T) -> Vec<u8> {
    let body = bincode::serialize(message).expect("a helper message always serializes");
    let len = u32::try_from(body.len()).expect("helper messages are small");
    let mut out = Vec::with_capacity(PREFIX + body.len());
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&body);
    out
}

/// The body length a prefix announces, refused past the bound before anything is allocated.
pub fn body_len(prefix: [u8; PREFIX]) -> Result<usize, FrameError> {
    let len = u32::from_be_bytes(prefix);
    match u64::from(len) <= MAX_DECODE_BYTES {
        true => Ok(len as usize),
        false => Err(FrameError::TooLong(len)),
    }
}

/// A body, read strictly: every byte must be part of the message.
pub fn decode<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, FrameError> {
    decode_strict(body).map_err(FrameError::Decode)
}
