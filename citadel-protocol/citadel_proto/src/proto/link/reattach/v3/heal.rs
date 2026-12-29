//! The client's v3 attempt on a new path (DESIGN.md §4): a signed proof over the session's
//! current chain link, the server's sealed answer checked against this attempt and path, then the
//! confirmation that commits it. The chain advances only once the confirmation is written.

use super::answer::{open_resumed, seal_confirm, ResumeAnswer};
use super::chain::Challenge;
use super::client::ClientResume;
use super::frame::{decode_answer, encode_confirm, encode_resume, resume_digest};
use super::given_up::{named_to, GivenUp};
use super::transcript::{seal_proof, sign};
use super::wire::{Resume, ResumeBinding, ResumeMode};
use super::zero_rtt::zero_rtt_with;
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::link::journal::resume::{client_journal, client_resumes};
use crate::proto::link::reattach::frame::{read_frame, write_frame, MAX_FIRST_FRAME_LEN};
use crate::proto::link::reattach::heal::{failed, Attempt, Failure, HealDial};
use crate::proto::link::reattach::heal_event::HealFailure;
use crate::proto::link::{C2sEstablisher, C2sPath};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::{random_bytes, ResumeToken};
use citadel_crypt::ratchets::Ratchet;
use citadel_io::egress_use::for_use;
use citadel_io::NetworkError;

/// Whether this attempt sends ahead of its answer: to a server that takes it.
fn sends_ahead<R: Ratchet, T: PlatformOps>(session: &CitadelSession<R, T>) -> bool {
    zero_rtt_with(inner_state!(session.state_container).adjacent_protocol_version)
}

/// Why an answer to a resume a later one replaced is dropped.
pub(crate) const SUPERSEDED: &str = "a later resume of the session replaced this one";

/// The link `b` answered, while its answer is still the one waited for.
pub(crate) fn answered_link<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    b: &ResumeBinding,
) -> Option<Challenge> {
    session.link.resume().as_ref()?.answered(b)
}

fn local(why: &'static str) -> Failure {
    failed(HealFailure::Local)(NetworkError::msg(why))
}

/// The frame this attempt sends, over the session's current link, and the ratchet that sealed
/// it, which opens the answer.
fn resume_frame<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    token: &ResumeToken,
    journal: &crate::proto::link::journal::resume::ClientJournal,
    ahead: bool,
) -> Result<(Resume, R), Failure> {
    let (attempt, n, c) = session
        .link
        .resume()
        .as_mut()
        .map(|held| held.ask(ResumeMode::Redial, || session.link.next_attempt()))
        .ok_or_else(|| local("the session holds no resumption"))?;
    resume_frame_over(
        session,
        token,
        attempt,
        journal,
        (n, c),
        ResumeMode::Redial,
        ahead,
    )
}

/// A resume over link `n`, `c`, signed and sealed with the session's keys; `ahead`, whether its
/// sender writes the journal's frames behind it before the answer (`zero_rtt`). A Migrate never
/// sends ahead: its old stream carries everything until the cutover.
///
/// To a server that reads them, it names the resumes made over `n` before it, and it joins them
/// itself: whichever of them the server commits, the others may still arrive. None is made over
/// a link the client left.
pub(crate) fn resume_frame_over<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    token: &ResumeToken,
    attempt: u64,
    journal: &crate::proto::link::journal::resume::ClientJournal,
    (n, c): (u64, Challenge),
    mode: ResumeMode,
    ahead: bool,
) -> Result<(Resume, R), Failure> {
    let names = named_to(inner_state!(session.state_container).adjacent_protocol_version);
    let mut resume = session.link.resume();
    let held = resume
        .as_mut()
        .ok_or_else(|| local("the session holds no resumption"))?;
    let made = held.made_over(n).ok_or_else(|| local(SUPERSEDED))?;
    let given_up = if names { made } else { GivenUp::default() };
    let framed = sealed(
        session,
        held,
        token,
        (attempt, mode, ahead),
        journal,
        (n, c),
        given_up,
    )?;
    held.made(resume_digest(&framed.0).map_err(failed(HealFailure::Local))?);
    Ok(framed)
}

/// A resume over link `n`, `c` that names `given_up`, signed with `held`'s key and sealed under
/// the session's latest ratchet, or its link's if that is newer, which it returns.
pub(crate) fn sealed<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    held: &ClientResume,
    token: &ResumeToken,
    (attempt, mode, ahead): (u64, ResumeMode, bool),
    journal: &crate::proto::link::journal::resume::ClientJournal,
    (n, c): (u64, Challenge),
    given_up: GivenUp,
) -> Result<(Resume, R), Failure> {
    let link = session
        .session_key()
        .ok_or_else(|| local("a resuming session has no device"))?
        .into();
    let keys = EndpointCryptoAccessor::C2S(session.state_container.clone());
    let version = keys
        .borrow_hr(None, |ratchet, _| held.seals_under(ratchet.version()))
        .map_err(failed(HealFailure::Local))?;
    keys.borrow_hr(Some(version), |ratchet, _| {
        let binding = ResumeBinding {
            link,
            epoch: n,
            attempt,
            mode,
            ratchet_version: ratchet.version(),
            path_nonce: random_bytes(),
            transport_binding: None,
            received: journal.received,
            resend_floor: journal.resend_floor,
            sent: journal.sent,
            rekey_abandoned: journal.rekey_abandoned,
            // Sending ahead, the frames after the server's last acknowledgement follow this
            // one at once; otherwise nothing is written behind it until the resume commits.
            resend_from: if ahead {
                journal.resend_floor + 1
            } else {
                journal.sent + 1
            },
            sig_scheme: held.scheme,
            given_up,
        };
        let proof = seal_proof(ratchet, &held.server, &binding, token, &c)?;
        let sig = sign(&held.signing, &binding, &proof)?;
        Ok((
            Resume {
                binding,
                proof,
                sig,
            },
            ratchet.clone(),
        ))
    })
    .map_err(failed(HealFailure::Local))?
    .map_err(failed(HealFailure::Local))
}

/// The confirmation of `b` was sent: the chain moves to `next`, as the server's does once it reads
/// it. Nothing else may move the chain between [`answered_link`] and this; if something did, the
/// ends hold different links and the next resume is refused, so it is logged as an error.
pub(crate) fn moves_on<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    b: &ResumeBinding,
    next: Challenge,
) {
    let mut held = session.link.resume();
    if !held.as_mut().is_some_and(|held| held.advance(b, next)) {
        log::error!(target: "citadel", "{}: the chain moved while resume {} was confirmed; its next resume will be refused", b.link, b.attempt);
    }
}

pub(in crate::proto::link::reattach) async fn resume_once<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    dial: &HealDial,
    token: &ResumeToken,
) -> Result<Attempt<T::Stream>, Failure> {
    let journal = match client_journal(session) {
        Ok(journal) => journal,
        Err(reason) => return Ok(Attempt::Refused(reason)),
    };
    let ahead = sends_ahead(session);
    let (frame, ratchet) = resume_frame(session, token, &journal, ahead)?;
    let b = frame.binding;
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
    let encoded = encode_resume(&frame).map_err(failed(HealFailure::Local))?;
    write_frame(&mut stream, &encoded).await.map_err(broke)?;
    if ahead {
        // The writer sends what follows the server's last acknowledgement, then new data, and
        // the session reads the answer first (`zero_rtt`).
        if let Err(reason) = client_resumes(session, journal.resend_floor) {
            return Ok(Attempt::Refused(reason));
        }
        return Ok(Attempt::Sent(stream, b));
    }
    let answer = read_frame(&mut stream, MAX_FIRST_FRAME_LEN)
        .await
        .map_err(broke)?;
    let sealed = match decode_answer(&answer).map_err(failed(HealFailure::Interrupted))? {
        ResumeAnswer::Refused(reason) => {
            log::warn!(target: "citadel", "{}: the server refused the resume, unsealed: {reason:?}", b.link);
            return Ok(Attempt::RefusedUnsealed(reason));
        }
        ResumeAnswer::Resumed(sealed) => sealed,
    };
    let resumed = open_resumed(&ratchet, &sealed, &b).ok_or_else(|| Failure {
        reason: HealFailure::AnswerInvalid,
        err: NetworkError::msg("the resume's answer did not open for this attempt and path"),
    })?;
    if let Err(reason) = client_resumes(session, resumed.received) {
        return Ok(Attempt::Refused(reason));
    }
    let next = answered_link(session, &b)
        .ok_or_else(|| local(SUPERSEDED))?
        .next_under(b.epoch + 1, &resumed.next_r, &ratchet)
        .map_err(failed(HealFailure::Local))?;
    let confirm = seal_confirm(&ratchet, b.attempt, &resumed.confirm_nonce)
        .and_then(|sealed| encode_confirm(&sealed))
        .map_err(failed(HealFailure::Local))?;
    write_frame(&mut stream, &confirm).await.map_err(broke)?;
    moves_on(session, &b, next);
    log::info!(target: "citadel", "{} resumed at ratchet version {}; its chain is at link {}", b.link, resumed.latest_version, b.epoch + 1);
    Ok(Attempt::Reattached(stream))
}
