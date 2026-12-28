//! A link that resumed by proof runs over the server relay (P2P.md §6.3), and its path work begins
//! anew, as it did when the link was made: the work it had before coordinated over sessions of
//! which at least one has ended. Both ends begin once the resume commits, and the work before it
//! ends here. A peer on a release that does not begin anew never meets this end, and the link
//! stays on the relay.
//!
//! Neither end's first frame may miss the other's coordination stream, so each opens its own
//! before the resume commits ([`prepare`]): the parked end before it answers, the resigning end
//! before it confirms.

use super::path_work::{begin as begin_path_work, Beginning};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::next_path::ResumedPath;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;

/// Ends the path work the link with `peer_cid` had, and opens its coordination stream on
/// `session`.
pub(super) fn prepare<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>, peer_cid: u64) {
    if let Some(to_server) = session.to_primary_stream.clone() {
        inner_mut_state!(session.state_container).open_next_path(peer_cid, to_server);
    }
}

/// What the path work of the link with `peer_cid` begins with. Taken before the link unparks, which
/// says that its path work is under way: whoever sees the link resumed can wait for its route.
pub(super) fn take<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
) -> Option<ResumedPath<R>> {
    let next = inner_mut_state!(session.state_container).take_next_path(peer_cid);
    if next.is_none() {
        log::warn!(target: "citadel", "The resumed link with {peer_cid} has no path work to begin; it stays on the server relay");
    }
    next
}

/// The link resumed: its path work begins on `session`.
pub(super) fn begin<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    next: ResumedPath<R>,
) {
    begin_path_work(
        next.facts,
        Beginning {
            session: session.clone(),
            connection_id: Some(next.connection_id),
            channel_signal: None,
            hole_punch_compat_stream: next.stream,
            sync_instant: Instant::now(),
            cancel_rx: next.cancel_rx,
            guard: next.guard,
        },
    );
}
