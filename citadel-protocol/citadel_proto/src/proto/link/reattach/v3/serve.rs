//! The server's side of a v3 resume on a new path (DESIGN.md §4): admit it, answer it sealed, and
//! commit only on the client's confirmation, the next frame on that path, within the seal
//! deadline. A resume never confirmed is abandoned with nothing consumed. A theft ends the
//! session and revokes its device's resume credential.

use super::admit_session::{Refused, Tentative};
use super::answer::{open_confirm, ResumeAnswer};
use super::frame::{encode_answer, read_confirm};
use super::serve_migrate::serve_migrate;
use super::theft::{stolen, TheftSink};
use super::wire::{Resume, ResumeMode};
use super::zero_rtt::{server_reads_confirm, server_skips_known, zero_rtt_with};
use crate::proto::link::drain::DRAIN_DEADLINE;
use crate::proto::link::journal::resume::server_resends;
use crate::proto::link::reattach::frame::Preface;
use crate::proto::link::reattach::frame::{write_frame, write_last_frame};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::{NodeResult, ResumeTheftSuspected};
use crate::proto::session::CitadelSession;
use crate::proto::session_manager::CitadelSessionManager;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use std::sync::atomic::Ordering;

pub(crate) async fn serve<R: Ratchet, T: PlatformOps>(
    session_manager: &CitadelSessionManager<R, T>,
    mut stream: T::Stream,
    frame: Resume,
) -> Result<(), NetworkError> {
    let b = frame.binding;
    let tentative = match session_manager.admit_resume(&frame) {
        Ok(tentative) => tentative,
        Err(Refused { reason, stolen }) => {
            log::info!(target: "citadel", "Resume of {} refused {reason:?}", b.link);
            if let (Some(session), Some(key)) = (stolen, b.link.c2s()) {
                stolen_session(&session, key.cid, key.device).await;
            }
            // Its client may have sent ahead of this answer, and go on sending until it reads it,
            // within its seal deadline: this end's is the bound. A node that no longer manages
            // links has none, and waits only the drain's.
            let linger = session_manager
                .link_mode()
                .managed()
                .map_or(DRAIN_DEADLINE, |links| links.policy().seal_deadline);
            let answer = encode_answer(&ResumeAnswer::Refused(reason))?;
            return write_last_frame(&mut stream, &answer, linger)
                .await
                .map_err(|err| NetworkError::generic(err.to_string()));
        }
    };
    let Tentative {
        session,
        key,
        ratchet,
        answer,
        received,
    } = tentative;
    let abandon = |why: &str| {
        log::info!(target: "citadel", "{}'s resume attempt {} was abandoned: {why}", b.link, b.attempt);
        session_manager.abandon_resume(&key, b.attempt);
        session.link.migrating().store(false, Ordering::SeqCst);
    };
    // Set before the answer: once the client has it, it may cut its old stream at any moment.
    let migrates = b.mode == ResumeMode::Migrate;
    session.link.migrating().store(migrates, Ordering::SeqCst);
    let answered = encode_answer(&ResumeAnswer::Resumed(answer))?;
    if let Err(err) = write_frame(&mut stream, &answered).await {
        abandon("its answer could not be written");
        return Err(NetworkError::generic(err.to_string()));
    }
    let Some(links) = session_manager.link_mode().managed().cloned() else {
        abandon("the node no longer manages links");
        return Ok(());
    };
    if migrates {
        let committing = (session, key, ratchet);
        return serve_migrate(session_manager, stream, &b, committing, &links).await;
    }
    // From a client that sends ahead: the frames it sent after `resend_from - 1`, which must not
    // pass this server's count, so none is missed.
    let ahead = zero_rtt_with(inner_state!(session.state_container).adjacent_protocol_version);
    let known = match b.resend_from.checked_sub(1).filter(|a| *a <= received) {
        Some(acked) if ahead => received - acked,
        None if ahead => {
            abandon("it sends ahead from past this server's count");
            return Ok(());
        }
        _ => 0,
    };
    log::debug!(target: "citadel", "{}: counted {received}, resends from {}; {known} already read", b.link, b.resend_from);
    let deadline = links.clock().now().after(links.policy().seal_deadline);
    let read = async {
        if ahead {
            server_reads_confirm(&mut stream, links.policy().journal.max_bytes).await
        } else {
            read_confirm(&mut stream)
                .await
                .map(|sealed| (sealed, Vec::new()))
        }
    };
    let confirm = citadel_io::tokio::select! {
        read = read => read,
        () = links.clock().sleep_until(deadline) => Err(NetworkError::msg("no confirmation within the seal deadline")),
    };
    let (sealed, kept) = match confirm {
        Ok(read) => read,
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
    if let Err(reason) = server_resends(&session, b.received) {
        log::warn!(target: "citadel", "{} committed a resume it cannot resend for ({reason:?}); it ends", b.link);
        session.shutdown();
        return Ok(());
    }
    log::info!(target: "citadel", "{} resumed; its chain is at link {n}", b.link);
    let preface = if ahead {
        match server_skips_known(&mut stream, kept, known).await {
            Ok(kept) => Some(Preface::Frames(kept)),
            Err(err) => {
                log::warn!(target: "citadel", "{} resumed, then its path failed: {err}", b.link);
                return Ok(());
            }
        }
    } else {
        None
    };
    if !session.link.offer(stream, preface) {
        log::warn!(target: "citadel", "{} ended before its resumed stream reached it", b.link);
    }
    Ok(())
}

/// The C2S session's side of a theft: it ends, and its server's kernel is told.
struct StolenSession<'a, R: Ratchet, T: PlatformOps>(&'a CitadelSession<R, T>);

impl<R: Ratchet, T: PlatformOps> TheftSink for StolenSession<'_, R, T> {
    fn end(&self) {
        self.0.shutdown();
    }

    fn report(&self, theft: ResumeTheftSuspected) {
        let cid = theft.cid;
        if self
            .0
            .kernel_tx
            .unbounded_send(NodeResult::ResumeTheftSuspected(theft))
            .is_err()
        {
            log::warn!(target: "citadel", "Kernel gone before C2S session {cid}'s theft could be reported");
        }
    }
}

/// A second holder of a session's keys tried to resume it: it ends, its device's resume
/// credential is revoked, and the server's kernel is told.
async fn stolen_session<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    cid: u64,
    device: citadel_user::device_cert::DeviceId,
) {
    log::error!(target: "citadel", "C2S session {cid} was resumed over a consumed link: a second holder of its keys");
    let credential = inner_state!(session.state_container)
        .connect_state
        .pq
        .resume_credential;
    stolen(
        &session.account_manager,
        &StolenSession(session),
        cid,
        device,
        credential,
    )
    .await;
}
