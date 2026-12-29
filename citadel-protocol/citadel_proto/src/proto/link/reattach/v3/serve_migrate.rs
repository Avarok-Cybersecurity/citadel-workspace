//! The server's side of a v3 Migrate on a new path (SWAP.md §2): the session keeps running on
//! its old stream while the client's resume is answered and confirmed. Once the confirmation
//! commits it, the new stream goes to the session, which cuts over to it (`link::swap_cut`):
//! nothing was fenced, and nothing is sent again. Never confirmed, it is abandoned with nothing
//! consumed, and the session never left its old stream.

use super::answer::open_confirm;
use super::frame::read_confirm;
use super::wire::{LinkName, ResumeBinding};
use crate::proto::link::reattach::frame::Preface;
use crate::proto::link::ManagedLinks;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_manager::CitadelSessionManager;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use std::sync::atomic::Ordering;

pub(super) async fn serve_migrate<R: Ratchet, T: PlatformOps>(
    session_manager: &CitadelSessionManager<R, T>,
    mut stream: T::Stream,
    b: &ResumeBinding,
    (session, key, ratchet): (CitadelSession<R, T>, LinkName, R),
    links: &ManagedLinks,
) -> Result<(), NetworkError> {
    let abandon = |why: &str| {
        log::info!(target: "citadel", "{}'s migrate attempt {} was abandoned: {why}", b.link, b.attempt);
        session_manager.abandon_resume(&key, b.attempt);
        session.link.migrating().store(false, Ordering::SeqCst);
    };
    let deadline = links.clock().now().after(links.policy().seal_deadline);
    let confirm = citadel_io::tokio::select! {
        read = read_confirm(&mut stream) => read,
        () = links.clock().sleep_until(deadline) => Err(NetworkError::msg("no confirmation within the seal deadline")),
    };
    let sealed = match confirm {
        Ok(sealed) => sealed,
        Err(err) => {
            abandon(&err.into_string());
            return Ok(());
        }
    };
    let confirmed = open_confirm(&ratchet, &sealed).filter(|(attempt, _)| *attempt == b.attempt);
    let Some((_, digest)) = confirmed else {
        abandon("no valid confirmation arrived");
        return Ok(());
    };
    let Some(n) = session_manager.commit_resume(&key, b.attempt, &digest) else {
        abandon("its confirmation matched nothing tentative");
        return Ok(());
    };
    log::info!(target: "citadel", "{} migrates to a new path; its chain is at link {n}", b.link);
    session.link.hold_migrate_ratchet(b.attempt, ratchet);
    let preface = Preface::Migrate {
        attempt: b.attempt,
        path_nonce: b.path_nonce,
    };
    if !session.link.offer(b.attempt, stream, Some(preface), None) {
        session.link.migrating().store(false, Ordering::SeqCst);
        log::warn!(target: "citadel", "{} ended, or resumed again, before its migrated stream reached it", b.link);
    }
    Ok(())
}
