//! A parked link resumes through the server (P2P.md §6.3): the resigning end presents its proof,
//! the parked end admits it under the chain it issued and answers sealed (`resume_steps`), and the
//! resigning end's sealed confirmation commits it, whereupon both ends run again. Each step is sealed under the
//! pair's own P2P ratchet; the server routes them (`server::p2p_resume`) and forges the pair's
//! relay routes when it relays an answer that resumed. Every refusal reads `ProofInvalid`: which
//! check failed is not told. Refused or unanswered, the resigning end ends the link, and its
//! application may connect afresh, unless the link left the park the resume began in: it runs
//! again or was parked anew, and is another resume's. An end that answered the peer's resume
//! of the same link withdraws its own (`crossed_resume`), and one whose peer is not signed in
//! yet stops presenting: both keep the link parked for the peer's resume (`park::hold`).

use super::crossed_resume::failure_ends_the_link;
use super::resume::Held;
use super::unresumed::{end, hold};
use crate::proto::link::reattach::v3::answer::ResumeAnswer;
use crate::proto::link::reattach::v3::frame::{decode_answer, encode_resume};
use crate::proto::link::reattach::v3::p2p::end::NewPath;
use crate::proto::link::reattach::v3::p2p::keys::LinkRatchets;
use crate::proto::link::reattach::v3::p2p::swap::{open_path, resumed};
use crate::proto::link::reattach::v3::wire::ResumeMode;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter;
use crate::proto::peer::p2p_park_slot::Unanswered;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::p2p_resume_step::P2pResumeStep;
use crate::proto::peer::peer_layer::{PeerConnectionType, PeerSignal};
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::random_bytes;
use crate::proto::state_container::C2S_IDENTITY_CID;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::NetworkError;
use citadel_types::crypto::SecurityLevel;
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;

pub(super) fn path_of<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
) -> Option<P2pPathCell> {
    let state = inner_state!(session.state_container);
    let vconn = state.active_virtual_connections.get(&peer_cid)?;
    Some(vconn.endpoint_container.as_ref()?.p2p_path.clone())
}

pub(super) fn held<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
) -> Held<R> {
    Held {
        peer_cid,
        state: session.state_container.clone(),
    }
}

/// Sends `step` towards `peer_cid` through the server, on `ticket`.
pub(super) fn send<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    step: P2pResumeStep,
    ticket: Ticket,
) -> Result<(), NetworkError> {
    let session_cid = session
        .session_cid
        .get()
        .ok_or_else(|| NetworkError::msg("the session has no CID"))?;
    let signal = PeerSignal::P2pResume {
        peer_conn_type: PeerConnectionType::LocalGroupPeer {
            session_cid,
            peer_cid,
        },
        step,
    };
    let to_server = session
        .to_primary_stream
        .clone()
        .ok_or_else(|| NetworkError::msg("the session has no stream"))?;
    let state = inner_state!(session.state_container);
    let ratchet = state
        .get_endpoint_container(C2S_IDENTITY_CID)?
        .ratchet_manager
        .get_ratchet(None)
        .ok_or_else(|| NetworkError::msg("no C2S ratchet"))?;
    let level = state
        .session_security_settings
        .map(|s| s.security_level)
        .unwrap_or(SecurityLevel::Standard);
    let timestamp = session.time_tracker.get_global_time_ns();
    let packet =
        packet_crafter::peer_cmd::craft_peer_signal(&ratchet, signal, ticket, timestamp, level)?;
    to_server
        .unbounded_send(packet)
        .map_err(|err| NetworkError::msg(err.to_string()))
}

/// The resigning end resumes its link with `peer_cid`, adopted parked; it runs again once the
/// peer's answer opens, or ends.
pub(crate) async fn present<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
) {
    let parked = |session: &CitadelSession<R, T>| {
        path_of(session, peer_cid).and_then(|path| path.park_slot().parked())
    };
    let began_in = parked(session);
    match resume(session, peer_cid).await {
        Ok(Presented::Resumed) => {
            log::info!(target: "citadel", "The link with {peer_cid} resumed by proof on the new session")
        }
        Ok(Presented::Withdrawn) => {
            log::info!(target: "citadel", "Answered {peer_cid}'s resume of the link; this end's own is withdrawn");
            hold(session, peer_cid);
        }
        Ok(Presented::PeerAbsent) => {
            log::info!(target: "citadel", "{peer_cid} is not signed in yet; the link waits for it to resume");
            hold(session, peer_cid);
        }
        Err(err) if failure_ends_the_link(began_in, parked(session)) => {
            log::warn!(target: "citadel", "The link with {peer_cid} did not resume: {err}");
            end(session, peer_cid);
        }
        Err(err) => {
            log::info!(target: "citadel", "A resume of the link with {peer_cid} failed after the link left the park it began in ({err}); the link is left as it is");
        }
    }
}

/// How a resume this end presented finished without failing.
enum Presented {
    /// The peer answered and this end confirmed: the link runs again.
    Resumed,
    /// This end answered the peer's resume instead; the peer's confirmation runs the link.
    Withdrawn,
    /// The peer has no session yet; it presents its own resume once it has one, if it carried
    /// the link too.
    PeerAbsent,
}

async fn resume<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
) -> Result<Presented, NetworkError> {
    let path = path_of(session, peer_cid).ok_or_else(|| NetworkError::msg("no link"))?;
    let held = held(session, peer_cid);
    let ratchet = held
        .at(held.latest())
        .ok_or_else(|| NetworkError::msg("no live P2P ratchet"))?;
    let received = inner_state!(session.state_container)
        .delivered_from(peer_cid)
        .ok_or_else(|| NetworkError::msg("no link"))?;
    let new_path = NewPath {
        mode: ResumeMode::Redial,
        path_nonce: random_bytes(),
        transport_binding: None,
        received,
        resend_floor: 0,
        sent: 0,
        rekey_abandoned: false,
        resend_from: 0,
    };
    let frame = path
        .move_slot()
        .with_resumption(|end| open_path(end, &ratchet, None, new_path))
        .ok_or_else(|| NetworkError::msg("no chain to resume by"))??;
    let ticket = Ticket(u128::from_be_bytes(random_bytes()));
    let Some(answered) = path.park_slot().await_answer(ticket) else {
        return Ok(Presented::Withdrawn);
    };
    send(
        session,
        peer_cid,
        P2pResumeStep::Present(encode_resume(&frame)?.to_vec()),
        ticket,
    )?;
    let answer = citadel_io::time::timeout(P2P_STAGE_TIMEOUT, answered)
        .await
        .map_err(|_| NetworkError::msg("no answer"))?
        .map_err(|_| NetworkError::msg("the link ended"))?;
    let bytes = match answer {
        Ok(bytes) => bytes,
        Err(Unanswered::Withdrawn) => return Ok(Presented::Withdrawn),
        Err(Unanswered::PeerAbsent) => return Ok(Presented::PeerAbsent),
        Err(Unanswered::NotRouted(why)) => {
            return Err(NetworkError::msg(format!(
                "the server would not route it: {why}"
            )))
        }
    };
    let sealed = match decode_answer(&bytes)? {
        ResumeAnswer::Resumed(sealed) => sealed,
        ResumeAnswer::Refused(reason) => {
            return Err(NetworkError::msg(format!("refused: {reason:?}")))
        }
    };
    let (confirm, answer) = path
        .move_slot()
        .with_resumption(|end| resumed(end, &ratchet, &frame, &sealed))
        .ok_or_else(|| NetworkError::msg("no chain to resume by"))??;
    super::resumed_path::prepare(session, peer_cid);
    send(session, peer_cid, P2pResumeStep::Confirm(confirm), ticket)?;
    // What the peer lacks goes before anything new: new sends wait for the unpark.
    inner_state!(session.state_container)
        .resend_from(peer_cid, answer.received)
        .ok_or_else(|| NetworkError::msg("the link ended"))?;
    let next = super::resumed_path::take(session, peer_cid);
    let _ = path.park_slot().unpark();
    if let Some(next) = next {
        super::resumed_path::begin(session, next);
    }
    Ok(Presented::Resumed)
}

/// The server refused to route the resume presented to `peer_cid` on `ticket`: its wait ends now
/// (and the link with it), not at the stage timeout. `false` when no resume waits on it: the
/// refusal is someone else's.
pub(crate) fn refused_by_server<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    ticket: Ticket,
    why: &str,
) -> bool {
    path_of(session, peer_cid).is_some_and(|path| path.park_slot().refuse(ticket, why.to_string()))
}
