//! The server's side of a reattach: holding a session whose stream dropped, and answering a
//! client that comes back for it over a fresh path.

use super::answer::answer;
use super::frame::{
    encode_answer, encode_outdated_answer, read_first_frame, write_frame, FirstFrame,
};
use super::{
    proof_opens, Integrity, Reattach, ReattachAnswer, ReattachRefusal, ReattachRefused, Reattached,
};
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::link::journal::resume::{ends_the_session, server_resumes};
use crate::proto::link::{login_deadline, session_link::Swapped, ManagedLinks};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet_crafter::peer_cmd::C2S_IDENTITY_CID;
use crate::proto::session::CitadelSession;
use crate::proto::session_manager::CitadelSessionManager;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::broadcast;
use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
use citadel_io::NetworkError;

/// Holds `session`, whose stream dropped, until its client reattaches (`Some`: the new stream),
/// the grace runs out, or the session is ended (`None`). While held it is not probed for liveness:
/// the grace is its deadline.
pub(crate) async fn server_hold<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    links: &ManagedLinks,
    cid: u64,
    token: ResumeToken,
    incoming: &mut Option<UnboundedReceiver<Swapped<T>>>,
    stopper: &mut broadcast::Receiver<()>,
) -> Option<Swapped<T>> {
    let incoming = incoming.as_mut()?;
    let clock = links.clock().clone();
    let now = clock.now();
    session.session_manager.reattach_dropped(cid, token, now);
    if let Some(key) = session.session_key() {
        session.session_manager.resume_dropped(&key, &token, now);
    }
    inner_mut_state!(session.state_container).link_held = true;
    log::info!(target: "citadel", "C2S session {cid} lost its stream; held for {:?} for its client to reattach", links.reattach_grace());
    let next = citadel_io::tokio::select! {
        stream = incoming.recv() => stream,
        () = clock.sleep_until(now.after(links.reattach_grace())) => {
            session.ended_involuntarily.store(true, std::sync::atomic::Ordering::SeqCst);
            None
        }
        _ = stopper.recv() => None,
    };
    let mut state = inner_mut_state!(session.state_container);
    state.link_held = false;
    if next.is_some() {
        let heard = session.time_tracker.get_global_time_ns();
        let _ = state.network_stats.last_keep_alive.replace(heard);
    }
    next
}

/// Answers a client's `frame` on `stream`, and on success hands the stream to the session it
/// reattached.
pub(crate) async fn serve<R: Ratchet, T: PlatformOps>(
    session_manager: &CitadelSessionManager<R, T>,
    mut stream: T::Stream,
    frame: Reattach,
) -> Result<(), NetworkError> {
    let (answer, session) = session_manager.admit_reattach(&frame);
    write_frame(&mut stream, &encode_answer(&answer)?)
        .await
        .map_err(|err| NetworkError::generic(err.to_string()))?;
    match (answer, session) {
        (ReattachAnswer::Reattached(_) | ReattachAnswer::Sealed(_), Some(session)) => {
            if !session
                .link
                .offer(frame.binding.attempt, stream, None, None)
            {
                log::warn!(target: "citadel", "C2S session {} ended, or reattached again, before this stream reached it", frame.binding.cid);
            }
        }
        (answer, _) => {
            log::info!(target: "citadel", "Reattach for {} answered {answer:?}", frame.binding.cid)
        }
    }
    Ok(())
}

/// One held session's try at a reattach's proof.
struct Opened<R> {
    /// The ratchet the proof opened under, to seal the answer with, and the form the client
    /// reads; `None` when the proof did not open.
    sealer: Option<(R, Integrity)>,
    /// The session's latest usable ratchet version.
    latest: Option<u32>,
}

impl<R> Opened<R> {
    fn opens(&self) -> bool {
        self.sealer.is_some()
    }
}

// What `inbound` names as `super::v3`, its path from here before it moved.
use super::v3;

#[path = "serve_inbound.rs"]
mod inbound;
