//! A v2 heal attempt: its reattach, a binding over the session's journal sealed with the
//! session's keys, sent on a fresh path, and the server's answer.

use super::answer::authenticated;
use super::frame::{decode_answer, encode_reattach, read_frame, write_frame, MAX_FIRST_FRAME_LEN};
use super::heal::{failed, Attempt, Failure, HealDial};
use super::heal_event::HealFailure;
use super::{seal_proof, Integrity, Reattach, ReattachBinding};
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::link::journal::resume::{client_journal, client_resumes, ClientJournal};
use crate::proto::link::{C2sEstablisher, C2sPath};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::egress_use::for_use;
use citadel_io::NetworkError;

/// A v2 reattach for attempt `attempt`, sealed with the session's keys, the ratchet that sealed
/// it, and the integrity its answer is checked under.
pub(crate) fn reattach_frame<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    cid: u64,
    token: &ResumeToken,
    attempt: u64,
    journal: &ClientJournal,
) -> Result<(Reattach, R, Integrity), Failure> {
    EndpointCryptoAccessor::C2S(session.state_container.clone())
        .borrow_hr(None, |ratchet, state| {
            // The server's version, as its login announced it.
            let integrity = Integrity::with_peer(state.adjacent_protocol_version);
            let binding = ReattachBinding {
                cid,
                attempt,
                ratchet_version: ratchet.version(),
                received: journal.received,
                resend_floor: journal.resend_floor,
                sent: journal.sent,
                rekey_abandoned: journal.rekey_abandoned,
            };
            seal_proof(ratchet, integrity, &binding, token)
                .map(|proof| (Reattach { binding, proof }, ratchet.clone(), integrity))
        })
        .map_err(failed(HealFailure::Local))?
        .map_err(failed(HealFailure::Local))
}

pub(super) async fn reattach_once<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    dial: &HealDial,
    cid: u64,
    token: &ResumeToken,
) -> Result<Attempt<T::Stream>, Failure> {
    let journal = match client_journal(session) {
        Ok(journal) => journal,
        Err(reason) => return Ok(Attempt::Refused(reason)),
    };
    let attempt = session.link.next_attempt();
    let (frame, ratchet, integrity) = reattach_frame(session, cid, token, attempt, &journal)?;
    let (listeners, rebinder) = (
        session.server_listeners.get(),
        session.session_manager.local_rebinder(),
    );
    let dialling = C2sEstablisher::<T>::open_path(
        &session.client_config,
        dial.verification,
        session.remote_peer,
        &listeners,
        dial.endpoint.clone(),
        &rebinder,
        crate::proto::link::ipv6_head_start(session.session_manager.link_mode()),
    );
    let C2sPath { mut stream, .. } = for_use(session.use_of_server(), dialling)
        .await
        .map_err(failed(HealFailure::Unreachable))?;
    let broke = |err: std::io::Error| {
        failed(HealFailure::Interrupted)(NetworkError::generic(err.to_string()))
    };
    let encoded = encode_reattach(&frame).map_err(failed(HealFailure::Local))?;
    write_frame(&mut stream, &encoded).await.map_err(broke)?;
    let answer = read_frame(&mut stream, MAX_FIRST_FRAME_LEN)
        .await
        .map_err(broke)?;
    let answer = decode_answer(&answer).map_err(failed(HealFailure::Interrupted))?;
    match authenticated(answer, &ratchet, integrity, &frame.binding) {
        Ok(Ok(reattached)) => {
            if reattached.latest_version != frame.binding.ratchet_version {
                log::info!(target: "citadel", "C2S session {cid} reattached at ratchet version {} (sealed under {})", reattached.latest_version, frame.binding.ratchet_version);
            }
            Ok(match client_resumes(session, reattached.received) {
                Ok(()) => {
                    if let Some(held) = session.link.resume().as_mut() {
                        held.reattached();
                    }
                    super::v3::rotation::client_applies_deferred(session);
                    Attempt::Reattached(stream)
                }
                Err(reason) => Attempt::Refused(reason),
            })
        }
        Ok(Err(reason)) => {
            log::warn!(target: "citadel", "C2S session {cid}: the server refused the reattach: {reason:?}");
            Ok(Attempt::Refused(reason))
        }
        Err(err) => Err(Failure {
            reason: HealFailure::AnswerInvalid,
            err,
        }),
    }
}
