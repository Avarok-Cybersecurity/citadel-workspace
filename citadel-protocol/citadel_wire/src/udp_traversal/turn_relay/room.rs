//! Whether a relay takes more, as it says itself. TURN has no word for load but one: a server at
//! the limit its operator set refuses an Allocate with 486 (Allocation Quota Reached) or 508
//! (Insufficient Capacity) (RFC 8656 §7.2, §18). The only way to hear it is to ask for one more
//! allocation, which is given back at once when it is granted.
//!
//! A refusal counts only when the server signed it with the credential's key: anybody on the way
//! can send an unsigned one. Everything else, a wrong credential or silence, says nothing of load.

use std::fmt;
use std::io;
use std::sync::Arc;

use super::{TurnAllocation, TurnServerCredential};

const CODE_QUOTA_REACHED: u16 = 486;
const CODE_INSUFFICIENT_CAPACITY: u16 = 508;

/// What a relay said when it was asked for one more allocation.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum RelayRoom {
    Takes,
    /// It is at its limit, or this credential's share of it is used up: 486 is both.
    Full,
    /// Nothing about its load.
    Unsaid,
}

/// Asks `server` for one more allocation and gives it back. `tls` must be `Some` for `turns:` URLs.
pub async fn room_on(
    server: &TurnServerCredential,
    tls: Option<Arc<rustls::ClientConfig>>,
) -> RelayRoom {
    match TurnAllocation::allocate(server, tls).await {
        Ok(_given_back) => RelayRoom::Takes,
        Err(why) if is_full(&why) => RelayRoom::Full,
        Err(why) => {
            log::debug!(target: "citadel", "[TURN] {} did not say whether it takes more: {why}", server.url.host);
            RelayRoom::Unsaid
        }
    }
}

/// A signed refusal for want of room.
#[derive(Debug)]
struct NoRoom {
    what: String,
    code: u16,
    reason: String,
}

impl fmt::Display for NoRoom {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "TURN {} rejected: {} {}",
            self.what, self.code, self.reason
        )
    }
}

impl std::error::Error for NoRoom {}

pub(super) fn speaks_of_room(code: u16) -> bool {
    matches!(code, CODE_QUOTA_REACHED | CODE_INSUFFICIENT_CAPACITY)
}

/// The error of a request the server refused for want of room, its answer's signature checked.
pub(super) fn refused(what: &str, code: u16, reason: &str) -> io::Error {
    io::Error::other(NoRoom {
        what: what.to_string(),
        code,
        reason: reason.to_string(),
    })
}

fn is_full(why: &io::Error) -> bool {
    why.get_ref().is_some_and(|inner| inner.is::<NoRoom>())
}

#[cfg(test)]
mod tests {
    use super::super::transaction::turn_error;
    use super::*;

    /// The same words, unsigned, are no `NoRoom`: only the check in `transact` makes one.
    #[test]
    fn only_a_checked_refusal_for_room_says_full() {
        assert!(is_full(&refused(
            "Allocate",
            486,
            "Allocation Quota Reached"
        )));
        assert!(!is_full(&turn_error(
            "Allocate",
            486,
            "Allocation Quota Reached"
        )));
        assert!(speaks_of_room(508) && !speaks_of_room(401) && !speaks_of_room(438));
    }
}
