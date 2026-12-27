//! Healing a C2S path found dead (`NodeRequest::RepathSession`).
//!
//! A path can die without either end hearing it end (a network change, sleep): the session's
//! stream stays open, and the keep-alive takes many minutes to notice. A connection supervisor
//! whose probes timed out (`session_probe`) asks for a repath instead of abandoning the session
//! (`session_abandon`): a managed client ends the stream as though it dropped and heals the path
//! (`link::reattach::heal`), keeping the session, its ratchet and its queued packets. A node that
//! cannot heal the session (legacy links, a server's session, a server too old to answer a
//! reattach) answers that it will not, and the caller falls back to abandoning it.
//!
//! A heal waits between its attempts. A host that hears the network may be back asks for the next
//! one now (`NodeRequest::WakeHeal`).

use crate::error::NetworkError;
use crate::proto::link::swap::{hold_for, Hold};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::remote::Ticket;
use crate::proto::session_manager::CitadelSessionManager;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::{error, ErrorCode};

/// The answer to [`NodeRequest::RepathSession`](crate::proto::node_request::NodeRequest).
#[derive(Debug, Clone)]
pub struct RepathResult {
    pub ticket: Ticket,
    pub session_cid: u64,
    /// The session is healing its path; its steps follow as `NodeResult::LinkHeal`. `false` when
    /// this node cannot heal it, and nothing was done.
    pub healing: bool,
}

/// The network may be back: the C2S session `session_cid`, if its link is down, tries to heal it now
/// instead of waiting for the next attempt. Not answered: the heal's
/// steps are reported as they always are.
pub struct WakeHeal {
    pub session_cid: u64,
}

impl<R: Ratchet, T: PlatformOps> CitadelSessionManager<R, T> {
    /// Ends the stream of the C2S session `cid` so its path is healed, if this node heals it.
    /// `Err` when this node holds no session for `cid`.
    pub fn repath_session(&self, cid: u64) -> Result<bool, NetworkError> {
        // A client holds one session per account. A server may hold several devices of `cid`;
        // it heals no path of its own, so it has nothing to do.
        let (session, held) = {
            let this = inner!(self);
            let sole = this.sessions.sole(cid).map(|(_, s)| s.clone());
            (sole, this.sessions.contains_cid(cid))
        };
        let session = match session {
            Some(session) => session,
            None if held => return Ok(false),
            None => return Err(error!(ErrorCode::SessionManagerNotActiveSession, cid)),
        };
        let heals = matches!(hold_for(&session), Some(Hold::Client { .. }));
        if heals {
            log::info!(target: "citadel", "C2S session {cid}'s path was found dead: healing it");
            session.link.repath();
        }
        Ok(heals)
    }

    /// The network may be back: ends the wait before the next attempt to heal the C2S session
    /// `cid`, within the bounds of `link::reattach::heal_schedule`. Nothing for a session this
    /// node does not hold, does not heal, or whose link is up.
    pub fn wake_heal(&self, cid: u64) {
        let session = inner!(self).sessions.sole(cid).map(|(_, s)| s.clone());
        if let Some(session) = session {
            if let Some(Hold::Client { links, .. }) = hold_for(&session) {
                session.link.wakes().wake(links.clock().now());
            }
        }
    }
}
