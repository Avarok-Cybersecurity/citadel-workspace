//! The messages between the agent and the helper (06 §6.1, 11 §11.3): one typed format with a
//! version, length-prefixed, read strictly and with a bound. Nothing here is a path, a command,
//! an interface name chosen by the caller, or free text.

use citadel_vpn::codec::{decode_strict, MAX_DECODE_BYTES};
use citadel_vpn::Plan;
use serde::{Deserialize, Serialize};
use std::net::IpAddr;

pub use crate::ended::{Ended, Notice, Why};
pub use crate::share::{CannotShare, ShareAsk, ShareFault, ShareOn, ShareSays, MAX_OWN};

/// The version the two greet each other with. A helper that differs refuses with `Update`.
pub const HELPER_PROTOCOL: u16 = 4;
/// The most addresses the agent may keep reachable outside the tunnel.
pub const MAX_CARRIERS: usize = 32;

/// Whether `ip` may be a carrier: one host the agent reaches outside the tunnel, never everything
/// and never this machine (loopback never leaves it, so it needs no exception).
pub fn is_carrier(ip: &std::net::IpAddr) -> bool {
    let broadcast = matches!(ip, std::net::IpAddr::V4(v4) if v4.is_broadcast());
    !(ip.is_unspecified() || ip.is_loopback() || ip.is_multicast() || broadcast)
}
/// The bytes of the length prefix in front of every message.
pub const PREFIX: usize = 4;

/// How often the agent says it is there while anything of its tunnel is in force.
pub const ALIVE_EVERY_SECS: u32 = 5;
/// Without the kill switch: how long an agent may say nothing before the helper puts back the
/// tunnel it left up. This is no kill switch, and nothing is ever blocked for this time: where the
/// Plan says hold, no silence ends anything.
pub const SILENT_TUNNEL_ENDS_AFTER_SECS: u32 = 10 * 60;

/// What the agent asks. `Hello` and `Stop` keep their place and shape in every version (a test
/// pins their bytes): a held machine must be stoppable by an agent that updated past its helper.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Request {
    Hello {
        protocol: u16,
    },
    Apply(Apply),
    /// The person turned the VPN off: undo everything. Honoured from the installed agent whatever
    /// version it greeted with, or before any greeting, also while another is connected, for the
    /// person who turned it on. Without a greeting it is a turn-off outside the agent, and recorded.
    Stop,
    /// The tunnel ended and the agent did not: take the device and its routes, and block, until an
    /// `Apply` replaces the block with its tunnel, without a gap, or the VPN is turned off. When
    /// this connection closes, the Plan's `OnAgentGone` decides.
    Hold,
    /// The agent is there: said every [`ALIVE_EVERY_SECS`]. A block an earlier agent left is this
    /// one's from then on. Where the Plan says restore, a tunnel whose agent has said nothing for
    /// [`SILENT_TUNNEL_ENDS_AFTER_SECS`] is put back.
    Alive,
    /// The person was told of the end of `tunnel`, and the agent has saved what follows from it.
    EndHeard {
        tunnel: u64,
    },
    /// The person allows the VPN on again after `TurnedOff`: forgets that end, and starts nothing.
    /// Taken like `Stop`: without a greeting, and while another is connected.
    AllowOn,
    /// The person turned the VPN off through the agent, and the agent could not save that: the helper
    /// keeps a `TurnedOff` for them. It turns nothing off. Taken like `AllowOn`.
    KeepOff,
    /// Taken on a connection that greeted with nothing else, also while another is connected.
    Share {
        protocol: u16,
        ask: ShareAsk,
    },
}

/// A Plan, and what the helper needs beside it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Apply {
    pub plan: Plan,
    /// The agent's own servers and relays: reachable outside the tunnel while the rules hold
    /// (06 §6.4, §6.5). Applying the same Plan again with new carriers changes only these.
    pub carriers: Vec<IpAddr>,
    /// The agent's own number for this tunnel, new with every plan: an end names it, so it is
    /// never taken for the end of a later one.
    pub tunnel: u64,
}

/// What the helper answers. `Update` and `Stopped` keep their place and shape in every version.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Response {
    Welcome {
        protocol: u16,
        /// The kill switch blocks with no tunnel, so the agent can offer "Turn VPN off" before it
        /// applies anything.
        blocking: bool,
        ended: Option<Ended>,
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
    /// The answer to `Hello` while the helper cannot finish putting the machine back from its
    /// journal: it listens, applies nothing new, and tries again on each request and on its own
    /// schedule.
    RecoveryFailed {
        at: Stuck,
    },
    /// The answer to `Hold`: blocking.
    Held,
    /// The answer to `Alive`, `EndHeard` and `AllowOn`.
    Heard,
    /// The answer to `KeepOff`: kept, and whether it is on disk (`Ended::on_disk`).
    Kept {
        on_disk: bool,
    },
    Share(ShareSays),
}

/// What a restore could not undo, by kind: the agent names it to the person (10.3), which a
/// step's index into a journal it never sees could not do. The index stays in the helper's log.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Stuck {
    /// The tunnel's device or an address on it.
    Device,
    /// A route.
    Route,
    /// The DNS settings the tunnel replaced.
    Dns,
    /// The helper's firewall table or anchor.
    Rules,
    /// The journal's file: it could not be read, written or cleared.
    Journal,
    /// A system tool the undo needs could not be started, so it changed nothing: no claim about
    /// what the machine still holds.
    Tool,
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
    /// Another agent already holds the tunnel.
    Busy,
    /// Linux: the installed agent, run by a person no administrator has allowed.
    NotAuthorised,
    /// Linux: not the agent the package installed.
    NotTheAgent,
    /// A step failed at the OS; everything taken was undone.
    Failed {
        step: u16,
    },
    /// Nothing is in force, so there is nothing to block with.
    NothingToHold,
    /// Nothing new is applied while an earlier restore is unfinished.
    RecoveryFailed {
        at: Stuck,
    },
    /// Another person of this computer turned the VPN on: they, or an administrator, turn it off.
    AnotherPersons,
    /// `KeepOff` while the asker's own tunnel or block is in force.
    StillOn,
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
