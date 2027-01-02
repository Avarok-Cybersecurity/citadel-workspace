//! How a workspace server confirms a member to the computer whose line it wants to use
//! (docs/plans/vpn/07 §7.10): the member's agent names that computer to its own server, and the
//! server tells the computer, over the computer's own session, whether the member may. What each
//! says rides in [`VpnHelloBody`](crate::VpnHelloBody), on the client-server lane only. Pure.

use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

/// The most computers one account may have open to be confirmed to, and the most accounts one
/// computer may be told of.
pub const MAX_CONFIRMED: usize = 256;

/// The most rooms and offices one computer may name in its offer.
pub const MAX_ROOMS: usize = 64;

/// How long the server's last word on an account stays good for a computer that cannot reach the
/// server, counted from when the server gave it; and how long the server keeps a member's
/// confirmation once the member's session dropped.
pub const WORD_GOOD_FOR: Duration = Duration::from_secs(600);

/// How often a computer that serves has the server give its words again: twice while they are
/// good, so one that goes unanswered ends nobody's tunnel.
pub const ASK_AGAIN_EVERY: Duration = Duration::from_secs(300);

/// What an account says to its own workspace server.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountSays {
    /// Counted up by the account's agent each time it wants an answer given anew. The server
    /// names the last one it heard, which dates its answer by the agent's own clock.
    pub round: u64,
    /// The computers this account wants to be confirmed to. One left out is withdrawn.
    pub confirm_me_to: BTreeSet<u64>,
    /// The rooms and offices this account's own exit is offered to. The people it names are its
    /// own affair and are never told here.
    pub offered_in: Vec<String>,
}

/// The server's answer to one connection of an account.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ServerSays {
    /// The last round heard. The same whatever became of what was asked: whether a computer it
    /// named exists, is connected or offers anything is not said.
    pub heard: u64,
    /// To an account whose exit is offered: the word on each account that asked to be confirmed
    /// to it. One not in here did not ask, or is not known since the server started.
    pub confirmed: BTreeMap<u64, Word>,
    /// To an account whose exit is offered in rooms: the people named in them whom it may see on
    /// their member lists, asked or not, at most [`MAX_CONFIRMED`]. They are told of the offer;
    /// whether one may use it is said once it asked.
    pub entitled: BTreeSet<u64>,
}

/// Whether an account that asked for it is confirmed to a computer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Word {
    /// It holds *Use VPN*. `in_rooms`: it is in a room or office the computer is offered to;
    /// which one is not said.
    Yes { in_rooms: bool },
    /// It does not hold *Use VPN*.
    No,
    /// It asks no more: it turned its VPN off, signed out, or has been away for too long.
    Withdrawn,
}

/// For a field appended to a body after its first version: a body from before it has no bytes
/// for it and reads as `None`.
pub(crate) fn appended<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Ok(Option::<T>::deserialize(deserializer).ok().flatten())
}

#[cfg(test)]
#[path = "confirm_tests.rs"]
mod tests;
