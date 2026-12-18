//! The client's supervised link: when a managed session's stream ends, redial the server and
//! reattach the session over the new path, on the link policy's heal schedule, until the
//! reattach grace runs out.
//!
//! [`next_attempt`] is the schedule, pure; [`client_heal`] runs it against the network. A refusal
//! ends the heal at once: the server no longer holds the session, so the session ends as a dropped
//! one always did and its application signs in again. Every step is reported to the kernel
//! ([`super::heal_event`]).

use super::answer::authenticated;
use super::frame::{decode_answer, encode_reattach, read_frame, write_frame, MAX_FIRST_FRAME_LEN};
use super::heal_event::{wait_until, HealFailure, HealStep, LinkHealEvent};
use super::{seal_proof, Integrity, Reattach, ReattachBinding, ReattachRefusal};
use crate::proto::endpoint_crypto_accessor::EndpointCryptoAccessor;
use crate::proto::link::journal::resume::{client_journal, client_resumes};
use crate::proto::link::{C2sEstablisher, C2sPath, ManagedLinks, Millis};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::session::CitadelSession;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::broadcast;
use citadel_io::{CertVerification, NetworkError, WebSocketEndpoint};
use citadel_link::{LinkPolicy, Role};
use std::sync::atomic::Ordering;

/// How a client dialled its server, to dial it again the same way.
#[derive(Clone, Debug)]
pub(crate) struct HealDial {
    pub(crate) verification: CertVerification,
    pub(crate) endpoint: Option<WebSocketEndpoint>,
}

/// When heal attempt `attempt` (1-based) may start, the previous one having ended at `now`, for a
/// link that dropped at `dropped`; `None` once the policy gives up: past its attempt cap, or at a
/// start no earlier than the reattach grace (or `give_up_after`, if sooner) after the drop.
pub(crate) fn next_attempt(
    policy: &LinkPolicy,
    dropped: Millis,
    now: Millis,
    attempt: u32,
) -> Option<Millis> {
    if policy.heal.max_attempts.is_some_and(|max| attempt > max) {
        return None;
    }
    let limit = policy
        .heal
        .give_up_after
        .map_or(policy.reattach_grace, |after| {
            after.min(policy.reattach_grace)
        });
    let at = now.after(policy.heal_wait(attempt, Role::Leader));
    (at < dropped.after(limit)).then_some(at)
}

/// What one attempt came to.
pub(super) enum Attempt<S> {
    Reattached(S),
    /// Refused where the refusal is authenticated, or by this client itself: the heal ends.
    Refused(ReattachRefusal),
    /// Refused unsealed (v3): anyone in the path could have sent it, so it costs this path only.
    /// A second ends the heal (THREATS.md T5, R4).
    RefusedUnsealed(ReattachRefusal),
}

/// Why one attempt did not come to anything, as reported and as logged.
pub(super) struct Failure {
    pub(super) reason: HealFailure,
    pub(super) err: NetworkError,
}

pub(super) fn failed(reason: HealFailure) -> impl FnOnce(NetworkError) -> Failure {
    move |err| Failure { reason, err }
}

/// Tells the session's kernel of one step of the heal. A kernel that is gone has nobody to tell.
fn report<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    cid: u64,
    attempt: u32,
    step: HealStep,
) {
    let event = NodeResult::LinkHeal(LinkHealEvent {
        session_cid: cid,
        attempt,
        step,
    });
    if session.kernel_tx.unbounded_send(event).is_err() {
        log::trace!(target: "citadel", "Kernel gone before C2S session {cid}'s heal step could be delivered");
    }
}

/// Heals `session`'s dropped path; `Some` is the new stream the session carries on over. Each
/// failed attempt, and how the heal ended, is reported to the kernel (`NodeResult::LinkHeal`); a
/// heal stopped on purpose reports nothing more.
pub(crate) async fn client_heal<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    links: &ManagedLinks,
    cid: u64,
    token: ResumeToken,
    stopper: &mut broadcast::Receiver<()>,
) -> Option<T::Stream> {
    let dial = session.link.dial()?.clone();
    let clock = links.clock().clone();
    let dropped = clock.now();
    let mut due = next_attempt(links.policy(), dropped, dropped, 1);
    let mut attempt = 0u32;
    let mut refused_unsealed = false;
    while let Some(at) = due {
        attempt += 1;
        citadel_io::tokio::select! {
            () = clock.sleep_until(at) => {}
            _ = stopper.recv() => return None,
        }
        let deadline = clock.now().after(links.policy().seal_deadline);
        let outcome = citadel_io::tokio::select! {
            outcome = attempt_once(session, &dial, cid, &token) => outcome,
            () = clock.sleep_until(deadline) => Err(Failure {
                reason: HealFailure::TimedOut,
                err: NetworkError::msg("the reattach took longer than the seal deadline"),
            }),
            _ = stopper.recv() => return None,
        };
        let outcome = match outcome {
            Ok(Attempt::RefusedUnsealed(reason)) if !refused_unsealed => {
                refused_unsealed = true;
                Err(Failure {
                    reason: HealFailure::RefusedUnsealed,
                    err: NetworkError::msg(format!("the server refused, unsealed: {reason:?}")),
                })
            }
            outcome => outcome,
        };
        match outcome {
            Ok(Attempt::Reattached(stream)) => {
                log::info!(target: "citadel", "C2S session {cid} reattached on attempt {attempt}");
                report(session, cid, attempt, HealStep::Reattached);
                return Some(stream);
            }
            Ok(Attempt::Refused(reason) | Attempt::RefusedUnsealed(reason)) => {
                session.ended_involuntarily.store(true, Ordering::SeqCst);
                report(session, cid, attempt, HealStep::Refused { reason });
                return None;
            }
            Err(Failure { reason, err }) => {
                log::warn!(target: "citadel", "C2S session {cid}: reattach attempt {attempt} failed ({reason:?}): {err}");
                let now = clock.now();
                due = next_attempt(links.policy(), dropped, now, attempt + 1);
                let next_retry_in = due.map(|at| wait_until(now, at));
                let detail = err.into_string();
                let step = HealStep::Failed {
                    reason,
                    detail,
                    next_retry_in,
                };
                report(session, cid, attempt, step);
            }
        }
    }
    session.ended_involuntarily.store(true, Ordering::SeqCst);
    report(session, cid, attempt, HealStep::GaveUp);
    None
}

/// One attempt: by v3 once the server issued the session a challenge, by v2 otherwise.
async fn attempt_once<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    dial: &HealDial,
    cid: u64,
    token: &ResumeToken,
) -> Result<Attempt<T::Stream>, Failure> {
    let resumes_by_v3 = session.link.resume().is_some();
    if resumes_by_v3 {
        super::v3::heal::resume_once(session, dial, token).await
    } else {
        reattach_once(session, dial, cid, token).await
    }
}

async fn reattach_once<R: Ratchet, T: PlatformOps>(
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
    let (frame, ratchet, integrity) = EndpointCryptoAccessor::C2S(session.state_container.clone())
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
        .map_err(failed(HealFailure::Local))?;
    let C2sPath { mut stream, .. } = C2sEstablisher::<T>::open_path(
        &session.client_config,
        dial.verification,
        session.remote_peer,
        dial.endpoint.clone(),
        &session.session_manager.local_rebinder(),
    )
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
                Ok(()) => Attempt::Reattached(stream),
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

#[cfg(test)]
#[path = "heal_tests.rs"]
mod tests;
