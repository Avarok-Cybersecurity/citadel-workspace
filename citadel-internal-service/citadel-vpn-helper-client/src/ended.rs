//! An end the agent did not ask for, and what else the helper tells it unasked. Part of the message
//! format (wire.rs), which exports these.

use serde::{Deserialize, Serialize};

/// The end of a tunnel or a block that its agent did not ask for. Told to the connected agent, and
/// in every greeting of the person whose it was until `EndHeard`, or until a new tunnel is up.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ended {
    /// The `Apply` that began it.
    pub tunnel: u64,
    pub why: Why,
    pub secs_ago: u32,
    /// Whether the helper has all it remembers on disk, written and synced. False: it knows this end
    /// now, and a restart of the computer may lose it.
    pub on_disk: bool,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Why {
    /// Without the kill switch: its agent was connected and said nothing for too long.
    AgentSilent,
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
