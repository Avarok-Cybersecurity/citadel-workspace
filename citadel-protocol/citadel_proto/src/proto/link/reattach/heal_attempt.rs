//! One attempt of a client's heal ([`super::heal`]): the resume the session holds a key for, or
//! the reattach that delivers that key.

use super::heal::{Attempt, Failure, HealDial};
use super::ReattachRefusal;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;

/// One attempt: by v3 once the server issued the session a challenge, by v2 otherwise.
///
/// A v3 resume refused `SchemeMismatch` found no key registered for the session: its
/// `RESUME_KEY` was lost with the link that carried it, and is still in the journal. Until the key
/// lands the server takes a v2 reattach, whose resend delivers it, so the attempt goes on as v2
/// over a new path. The downgrade lock stays the server's: once the key is registered it refuses
/// any v2 reattach, so a forged `SchemeMismatch` gains nothing.
pub(super) async fn attempt_once<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    dial: &HealDial,
    cid: u64,
    token: &ResumeToken,
) -> Result<Attempt<T::Stream>, Failure> {
    let resumes_by_v3 = session.link.resume().is_some();
    if !resumes_by_v3 {
        return super::heal_frame::reattach_once(session, dial, cid, token).await;
    }
    match super::v3::heal::resume_once(session, dial, token).await? {
        Attempt::RefusedUnsealed(ReattachRefusal::SchemeMismatch) => {
            no_key_yet(session, dial, cid, token).await
        }
        attempt => Ok(attempt),
    }
}

/// The v2 reattach after a v3 resume refused `SchemeMismatch`, whether the refusal answered the
/// attempt or a resume sent ahead of it (`client_heal`).
pub(super) async fn no_key_yet<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    dial: &HealDial,
    cid: u64,
    token: &ResumeToken,
) -> Result<Attempt<T::Stream>, Failure> {
    log::info!(target: "citadel", "C2S session {cid}: the server holds no resume key yet; reattaching by v2, which delivers it");
    super::heal_frame::reattach_once(session, dial, cid, token).await
}
