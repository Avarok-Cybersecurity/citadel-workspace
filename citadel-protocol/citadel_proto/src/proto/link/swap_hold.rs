//! Whether a session whose stream ended is held for another, and by which end.

use crate::constants::{protocol_version_at_least, LINK_JOURNAL_SINCE};
use crate::proto::link::journal::LinkLedger;
use crate::proto::link::ManagedLinks;
use crate::proto::misc::local_rebind::LeftBehind;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::{CitadelSession, SessionState};
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;

/// Why a session may be held rather than ended when its stream ends.
pub(crate) enum Hold {
    /// Server: wait for the client's reattach.
    Server {
        links: ManagedLinks,
        cid: u64,
        token: ResumeToken,
    },
    /// Client: heal the path.
    Client {
        links: ManagedLinks,
        cid: u64,
        token: ResumeToken,
    },
}

/// Whether `session`, its stream gone, is held: only a connected session of a managed node whose
/// session was issued a resume token, and only between two ends that journal what they send
/// (`LINK_JOURNAL_SINCE`), so the session it keeps has lost no frame. A session ending on purpose
/// is never held.
pub(crate) fn hold_for<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) -> Option<Hold> {
    let links = session.session_manager.link_mode().managed()?.clone();
    if session.state.get() != SessionState::Connected {
        return None;
    }
    let peer_version = inner_state!(session.state_container).adjacent_protocol_version;
    let journals = session.link.ledger().is_some_and(LinkLedger::is_on);
    if !journals || !protocol_version_at_least(peer_version, LINK_JOURNAL_SINCE) {
        return None;
    }
    let cid = session.session_cid.get()?;
    if session.is_server {
        let token = session.resume.get().issued()?;
        return Some(Hold::Server { links, cid, token });
    }
    session.link.dial()?;
    let token = session.session_manager.resume_token(cid)?;
    Some(Hold::Client { links, cid, token })
}

/// Whether `session` is a client's that heals its own path: its stream may be ended, and the
/// session goes on over the next one with nothing lost.
pub(crate) fn heals_itself<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) -> bool {
    matches!(hold_for(session), Some(Hold::Client { .. }))
}

/// Resolves once the network the running stream was opened on is `left`, for a session that can
/// leave the stream with it; never for one that would end with its stream.
pub(in crate::proto::link) async fn client_leaves<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    left: LeftBehind,
) {
    left.await;
    if !heals_itself(session) {
        std::future::pending::<()>().await;
    }
}
