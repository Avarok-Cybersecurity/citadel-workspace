//! The parked end's part in a resume through the server (P2P.md §6.3), and where every step that
//! arrives goes: the resigning end's answer to the resume it waits on; a presented resume, which
//! only a parked link admits, under the chain it issued, answering sealed or `ProofInvalid`; and
//! the confirmation that commits what it answered, whereupon the link runs again. An answered
//! resume not confirmed within the seal deadline is abandoned, and the park given up.

use super::resume_relayed::{end, held, path_of, send};
use crate::proto::link::reattach::v3::answer::ResumeAnswer;
use crate::proto::link::reattach::v3::frame::{decode_resume, encode_answer};
use crate::proto::link::reattach::v3::p2p::keys::LinkRatchets;
use crate::proto::link::reattach::v3::p2p::swap::{answer_held, confirmed};
use crate::proto::link::reattach::v3::wire::ResumeRefusal;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::p2p_resume_step::P2pResumeStep;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::random_bytes;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;

/// A step of a resume arrived from `peer_cid`, through the server.
pub(crate) fn on_step<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    step: P2pResumeStep,
    ticket: Ticket,
) {
    let Some(path) = path_of(session, peer_cid) else {
        return;
    };
    match step {
        P2pResumeStep::Answer(bytes) => {
            let _ = path.park_slot().deliver_answer(bytes);
        }
        // Only a parked link is resumed; anything else stays silent, so another device of this
        // account that holds no such link does not answer for the one that does.
        P2pResumeStep::Present(bytes) if path.is_parked() => {
            let reply = admit(session, &path, peer_cid, &bytes);
            if let Err(err) = reply.and_then(|reply| send(session, peer_cid, reply, ticket)) {
                log::warn!(target: "citadel", "Could not answer {peer_cid}'s resume: {err}");
            }
        }
        P2pResumeStep::Present(_) => {}
        P2pResumeStep::Confirm(seal) => {
            let Some((version, received)) = path.park_slot().take_answered() else {
                return;
            };
            let held = held(session, peer_cid);
            let committed = held
                .at(version)
                .and_then(|ratchet| {
                    path.move_slot()
                        .with_resumption(|end| confirmed(end, &ratchet, &seal))
                })
                .flatten();
            let resent = committed.and_then(|_| {
                inner_state!(session.state_container).resend_from(peer_cid, received)
            });
            if resent.is_some() && path.park_slot().unpark() {
                log::info!(target: "citadel", "The parked link with {peer_cid} resumed by proof");
            }
        }
    }
}

/// The parked end admits the peer's resume: its sealed answer, or a refusal.
fn admit<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    path: &P2pPathCell,
    peer_cid: u64,
    bytes: &[u8],
) -> Result<P2pResumeStep, NetworkError> {
    let now = session
        .session_manager
        .link_mode()
        .managed()
        .map(|links| links.clock().now())
        .ok_or_else(|| NetworkError::msg("not a managed node"))?;
    let frame = decode_resume(&BytesMut::from(bytes))
        .ok_or_else(|| NetworkError::msg("not a resume"))??;
    let received = inner_state!(session.state_container)
        .delivered_from(peer_cid)
        .ok_or_else(|| NetworkError::msg("no link"))?;
    let held = held(session, peer_cid);
    let (r, nonce) = (random_bytes(), random_bytes());
    let answered = answer_held(
        path.move_slot(),
        &frame,
        None,
        now,
        &held,
        received,
        r,
        nonce,
    )
    .unwrap_or(Err(ResumeRefusal::NotHeld));
    let reply = match answered {
        Ok(answered) => {
            path.park_slot().answered(
                answered.attempt,
                frame.binding.ratchet_version,
                frame.binding.received,
            );
            seal_deadline(session, path, answered.attempt);
            ResumeAnswer::Resumed(answered.sealed)
        }
        Err(reason) => {
            log::warn!(target: "citadel", "Refused {peer_cid}'s resume of a parked link: {reason:?}");
            if reason == ResumeRefusal::TheftSuspected {
                end(session, peer_cid);
            }
            ResumeAnswer::Refused(ResumeRefusal::ProofInvalid)
        }
    };
    Ok(P2pResumeStep::Answer(encode_answer(&reply)?.to_vec()))
}

/// The resume answered as `attempt` commits only by a confirmation within the seal deadline, as a
/// C2S resume does (`reattach::v3::serve`): past it, the attempt is abandoned and the park given
/// up (`link::p2p::park`), rather than held to the grace's end for a confirmation that is lost.
fn seal_deadline<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    path: &P2pPathCell,
    attempt: u64,
) {
    let Some(links) = session.session_manager.link_mode().managed().cloned() else {
        return;
    };
    let deadline = links.clock().now().after(links.policy().seal_deadline);
    let path = path.clone();
    spawn!(async move {
        links.clock().sleep_until(deadline).await;
        if path.park_slot().take_unconfirmed(attempt) {
            let _ = path.move_slot().with_resumption(|end| end.abandon(attempt));
            path.park_slot().give_up();
        }
    });
}
