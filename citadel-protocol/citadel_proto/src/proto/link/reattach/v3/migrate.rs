//! The client's side of a v3 Migrate (SWAP.md §2): make-before-break. A new path is dialled
//! through a [`PathDialer`], the session's resume is sent on it (mode `Migrate`, nothing fenced)
//! and its sealed answer read, all while the old path carries the session's traffic. Only then
//! does the running stream cut over (`link::swap_cut`), writing the confirmation first on the new
//! path. A migrate that fails before that leaves the session where it was.

use super::answer::{open_resumed, seal_confirm, ResumeAnswer};
use super::frame::{decode_answer, encode_confirm, encode_resume};
use super::heal::{answered_link, resume_frame_over, SUPERSEDED};
use super::wire::ResumeMode;
use super::zero_rtt::zero_rtt_with;
use crate::proto::link::journal::resume::client_journal_live;
use crate::proto::link::path_dialer::PathDialer;
use crate::proto::link::reattach::frame::{read_frame, write_frame, MAX_FIRST_FRAME_LEN};
use crate::proto::link::swap::{hold_for, Hold};
use crate::proto::link::swap_cut::MigrateHandoff;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::egress_use::for_use;
use citadel_io::tokio::sync::oneshot;
use citadel_io::NetworkError;
use std::sync::atomic::Ordering;

fn refused(why: impl Into<String>) -> NetworkError {
    NetworkError::msg(why.into())
}

/// Moves `session` onto a path `dialer` opens. `Ok` once the session runs on it; `Err` leaves it
/// on the path it ran on.
pub(crate) async fn client_migrates<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    dialer: &dyn PathDialer<T>,
) -> Result<(), NetworkError> {
    let Some(Hold::Client { links, token, .. }) = hold_for(session) else {
        return Err(refused(
            "only a managed client's connected session migrates",
        ));
    };
    let version = inner_state!(session.state_container).adjacent_protocol_version;
    if !zero_rtt_with(version) {
        return Err(refused("the server predates 0.12.16 and takes no migrate"));
    }
    // Set before the link is read (`answered`): from here no rotation moves the client's chain
    // until the migrate ended (`rotation::client_received`).
    if session.link.migrating().swap(true, Ordering::SeqCst) {
        return Err(refused("a migrate of this session is already under way"));
    }
    let _ends = MigrateEnds(session);
    log::info!(target: "citadel", "C2S session {:?} migrates to {}", session.session_cid.get(), dialer.describe());
    let deadline = links.clock().now().after(links.policy().seal_deadline);
    let answered = citadel_io::tokio::select! {
        handoff = answered(session, &token, dialer) => handoff,
        () = links.clock().sleep_until(deadline) => Err(refused("the migrate was not answered within the seal deadline")),
    };
    let (handoff, done) = answered?;
    if !session.link.hand_off(handoff) {
        return Err(refused("the session ended before it could migrate"));
    }
    // The running stream cuts over, and the migrate ends once the server's first swap frame on
    // the new path opened, which it writes only after it committed. A session between streams
    // (healing) moves once one runs, or never: a handoff nobody waits on is dropped (`swap_cut`).
    // Two seal deadlines: the server's boundary may be waited for one before a rewind is asked.
    let deadline = links.clock().now().after(links.policy().seal_deadline * 2);
    let moved = citadel_io::tokio::select! {
        moved = done => moved.map_err(|_| refused("the session stopped before the server committed")),
        () = links.clock().sleep_until(deadline) => Err(refused("the server's commit was not seen within two seal deadlines")),
    };
    moved?.map_err(refused)
}

/// Ends a migrate however it ends: the flag clears and a link deferred meanwhile is applied.
struct MigrateEnds<'a, R: Ratchet, T: PlatformOps>(&'a CitadelSession<R, T>);

impl<R: Ratchet, T: PlatformOps> Drop for MigrateEnds<'_, R, T> {
    fn drop(&mut self) {
        super::rotation::client_migrate_ended(self.0);
    }
}

type Answered<T> = (MigrateHandoff<T>, oneshot::Receiver<Result<(), String>>);

/// The new path dialled, the resume sent and its sealed answer opened.
async fn answered<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    token: &ResumeToken,
    dialer: &dyn PathDialer<T>,
) -> Result<Answered<T>, NetworkError> {
    let journal = client_journal_live(session)
        .map_err(|reason| refused(format!("the session cannot migrate: {reason:?}")))?;
    let (attempt, n, c) = match session.link.resume().as_mut() {
        Some(held) if held.redialling() => {
            return Err(refused("the session is healing its path"));
        }
        Some(held) => held.ask(ResumeMode::Migrate, || session.link.next_attempt()),
        None => return Err(refused("the server issued this session no resumption")),
    };
    let made = resume_frame_over(
        session,
        token,
        attempt,
        &journal,
        (n, c),
        ResumeMode::Migrate,
        false,
    );
    let (frame, ratchet) = made.map_err(|failure| failure.err)?;
    let b = frame.binding;
    let mut stream = for_use(session.use_of_server(), dialer.dial()).await?;
    // The dial can outlast a heal. A resume it superseded is not sent: the server may have moved
    // past the link it answers. A heal can still commit while this one is on its way.
    if answered_link(session, &b).is_none() {
        return Err(refused(SUPERSEDED));
    }
    let broke = |err: std::io::Error| NetworkError::generic(err.to_string());
    write_frame(&mut stream, &encode_resume(&frame)?)
        .await
        .map_err(broke)?;
    let answer = read_frame(&mut stream, MAX_FIRST_FRAME_LEN)
        .await
        .map_err(broke)?;
    let sealed = match decode_answer(&answer)? {
        ResumeAnswer::Refused(reason) => {
            log::warn!(target: "citadel", "{}: the server refused the migrate, unsealed: {reason:?}", b.link);
            return Err(refused(format!(
                "the server refused the migrate: {reason:?}"
            )));
        }
        ResumeAnswer::Resumed(sealed) => sealed,
    };
    let resumed = open_resumed(&ratchet, &sealed, &b)
        .ok_or_else(|| refused("the migrate's answer did not open for this attempt and path"))?;
    let next = c.next_under(b.epoch + 1, &resumed.next_r, &ratchet)?;
    let confirm = encode_confirm(&seal_confirm(&ratchet, b.attempt, &resumed.confirm_nonce)?)?;
    session.link.hold_migrate_ratchet(b.attempt, ratchet);
    let (done, moved) = oneshot::channel();
    let handoff = MigrateHandoff {
        stream,
        binding: b,
        confirm,
        next,
        done,
    };
    Ok((handoff, moved))
}
