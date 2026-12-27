//! The messages between the agent and the helper (06 §6.1, 11 §11.3): one typed format with a
//! version, length-prefixed, read strictly and with a bound. Nothing here is a path, a command,
//! an interface name chosen by the caller, or free text.

use citadel_vpn::codec::{decode_strict, MAX_DECODE_BYTES};
use citadel_vpn::Plan;
use serde::{Deserialize, Serialize};
use std::net::IpAddr;

/// The version the two greet each other with. A helper that differs refuses with `Update`.
pub const HELPER_PROTOCOL: u16 = 2;
/// The most addresses the agent may keep reachable outside the tunnel.
pub const MAX_CARRIERS: usize = 32;

/// Whether `ip` may be a carrier: one host the agent reaches outside the tunnel, never everything
/// and never this machine (loopback never leaves it, so it needs no exception).
pub fn is_carrier(ip: &std::net::IpAddr) -> bool {
    let broadcast = matches!(ip, std::net::IpAddr::V4(v4) if v4.is_broadcast());
    !(ip.is_unspecified() || ip.is_loopback() || ip.is_multicast() || broadcast)
}
/// The longest a block's clock runs (12.3: never blocked for ever), whatever an agent asks: the
/// helper refuses a longer limit. Also how long a block lasts whose saved state the helper cannot
/// read, from when it found that.
pub const KILL_SWITCH_HOLD_SECS: u32 = 10 * 60;
/// The bytes of the length prefix in front of every message.
pub const PREFIX: usize = 4;

/// How often the agent says it is there while anything of its tunnel is in force.
pub const ALIVE_EVERY_SECS: u32 = 5;
/// How long an agent may say nothing before the helper counts its block's time without it.
pub const SILENT_AFTER_SECS: u32 = 30;

/// What the agent knows of its workspace while it blocks.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Workspace {
    /// Its session is there: a block has no clock, and one that runs ends.
    There,
    /// It has been away for this long: the block's time counts from then. A clock that already
    /// runs keeps the earlier start, so no repeat and no restart makes a block last longer.
    Away { for_secs: u32 },
}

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
    /// The tunnel ended and the agent did not: take the device and its routes, and block, with the
    /// clock `workspace` says. When this connection closes, the Plan's `OnAgentGone` decides. An
    /// `Apply` replaces the block with its tunnel without a gap.
    Hold {
        workspace: Workspace,
    },
    /// The agent is there. Over a block it moves the clock as `Hold` does; it changes no rule.
    /// Said every [`ALIVE_EVERY_SECS`]. After [`SILENT_AFTER_SECS`] without a word the time counts
    /// from the last one, over a block and, where the Plan says hold, over a tunnel that is up: at
    /// its limit everything is put back, unless the workspace is there again. A tunnel that is up
    /// stays as it is until then, and its clock is not in the answer. Where the Plan says restore,
    /// any word clears the silence over a tunnel.
    Alive {
        workspace: Workspace,
    },
    /// The person was told of the end of `tunnel`, and the agent has saved what follows from it.
    EndHeard {
        tunnel: u64,
    },
    /// The person allows the VPN on again after `TurnedOff`: forgets that end, and starts nothing.
    /// Taken like `Stop`: without a greeting, and while another is connected.
    AllowOn,
}

/// A Plan, and what the helper needs beside it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Apply {
    pub plan: Plan,
    /// The agent's own servers and relays: reachable outside the tunnel while the rules hold
    /// (06 §6.4, §6.5). Applying the same Plan again with new carriers changes only these.
    pub carriers: Vec<IpAddr>,
    /// How long the rules hold after the agent goes without a stop, when the Plan says hold: at
    /// most [`KILL_SWITCH_HOLD_SECS`].
    pub hold_limit_secs: u32,
    /// The agent's own number for this tunnel, new with every plan: an end names it, so it is
    /// never taken for the end of a later one.
    pub tunnel: u64,
}

/// What the helper answers. `Update` and `Stopped` keep their place and shape in every version.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Response {
    Welcome {
        protocol: u16,
        /// A hold in force (the kill switch with no tunnel) and the seconds it has left, so the
        /// agent can offer "Turn VPN off" before it applies anything.
        hold_left_secs: Option<u32>,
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
    /// The answer to `Hold`: blocking. `left_secs` is what the block's clock has left; none while
    /// it has no clock.
    Held {
        left_secs: Option<u32>,
    },
    /// The answer to `Alive`, with the same `left_secs`, and to `EndHeard` and `AllowOn`,
    /// with none.
    Heard {
        left_secs: Option<u32>,
    },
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
    HoldLimit,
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
}

/// The end of a tunnel or a block that its agent did not ask for. Told to the connected agent, and
/// in every greeting of the person whose it was until `EndHeard`, or until a new tunnel is up.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ended {
    /// The `Apply` that began it.
    pub tunnel: u64,
    pub why: Why,
    pub secs_ago: u32,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Why {
    /// The block's time was up, with the workspace away.
    WorkspaceAway,
    /// The same, with an agent connected that said nothing.
    AgentSilent,
    /// The same, after the agent had gone.
    AgentGone,
    /// The same, for a block whose saved state could not be read.
    Unread,
    /// The person turned the VPN off outside the agent.
    TurnedOff,
}

/// What the helper tells the agent unasked.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Notice {
    /// The default route moved: rebind the sockets (06 §6.7).
    DefaultRouteChanged,
    /// Everything is put back and traffic leaves outside the VPN. After `TurnedOff` this connection
    /// closes, and the agent blocks nothing again by itself; otherwise it stays open.
    Ended(Ended),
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
