//! A hook that makes a session refuse one inbound group packet for real (see `test_hooks`).
//!
//! The packet's anti-replay number is spent on a copy of it first, so the anti-replay window
//! refuses the packet itself, exactly as it refuses one overtaken past the window
//! (`packet_processor::refusal`), without sending 65,536 packets to get there.

use super::lock;
use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};

/// (receiving side is the server, session CID, sender: the peer's CID, or 0 for the other end
/// of C2S).
static REFUSALS: OnceLock<Mutex<HashSet<(bool, u64, u64)>>> = OnceLock::new();

/// The session `session_cid` refuses the next group packet it receives from `from` (a peer's
/// CID, or 0 for the other end of C2S), once: the server's session of that CID when `at_server`,
/// else the client's.
pub fn refuse_next_group_packet(at_server: bool, session_cid: u64, from: u64) {
    let _ = lock(&REFUSALS, HashSet::new).insert((at_server, session_cid, from));
}

/// Whether the group packet `session_cid` just received from `from` is the one to refuse; true
/// once per [`refuse_next_group_packet`].
pub(crate) fn refuses_group_packet(is_server: bool, session_cid: Option<u64>, from: u64) -> bool {
    session_cid.is_some_and(|cid| lock(&REFUSALS, HashSet::new).remove(&(is_server, cid, from)))
}
