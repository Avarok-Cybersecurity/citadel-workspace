//! How long a server stays with a client whose resume it refused, so the refusal is read
//! (`frame::write_last_frame`). A client that sent ahead of the answer (`SWAP_SINCE`) goes on
//! sending until it reads it, within its seal deadline; a server gone by then resets what the
//! client had not read, and with a `SchemeMismatch` the client loses the news that it is to go on
//! by v2. A refusal that concerns no session held here gets the drain's short wait: a client that
//! loses one tries again and is refused again, within its own schedule.

use super::wire::{ResumeMode, ResumeRefusal};
use crate::proto::link::drain::DRAIN_DEADLINE;
use crate::proto::link::reattach::frame::Linger;
use crate::proto::link::ManagedLinks;
use crate::proto::misc::primary_frame::MAX_PRIMARY_FRAME_LEN;
use citadel_io::tokio::sync::OwnedSemaphorePermit;

/// How many refused paths a node waits out for as long as a client may take. Past it, a refusal
/// gets the short wait: a client that loses one asks again. Each costs a socket and 4 KiB.
pub(crate) const MAX_LINGERING: usize = 64;

/// The wait for a client refused `reason` in `mode`, and its claim on [`MAX_LINGERING`] when it is
/// the long one.
pub(super) fn lingers(
    links: Option<&ManagedLinks>,
    mode: ResumeMode,
    reason: ResumeRefusal,
) -> (Linger, Option<OwnedSemaphorePermit>) {
    // As much as a client keeps to send again, so as much as it can have sent ahead.
    let max_bytes = links.map_or(MAX_PRIMARY_FRAME_LEN, |l| l.policy().journal.max_bytes);
    let claim = links
        .filter(|_| sent_ahead(mode, reason))
        .and_then(|links| {
            let claim = links.lingering().clone().try_acquire_owned().ok()?;
            Some((links.policy().seal_deadline, claim))
        });
    let (at_most, claim) = match claim {
        Some((seal_deadline, claim)) => (seal_deadline, Some(claim)),
        None => (DRAIN_DEADLINE, None),
    };
    (Linger { at_most, max_bytes }, claim)
}

/// Whether a client refused `reason` may have sent ahead on a session held here: a redial's does,
/// a Migrate's sends nothing until it is answered.
fn sent_ahead(mode: ResumeMode, reason: ResumeRefusal) -> bool {
    let no_session = matches!(reason, ResumeRefusal::NotHeld | ResumeRefusal::RateLimited);
    mode == ResumeMode::Redial && !no_session
}

#[cfg(test)]
#[path = "linger_tests.rs"]
mod tests;
