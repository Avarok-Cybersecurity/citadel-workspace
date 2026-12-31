//! The client's supervised link: when a managed session's stream ends, redial the server and
//! reattach the session over the new path, on the link policy's heal schedule, until the
//! reattach grace runs out. A change of this device's network is no failure of the server's: an
//! attempt it overtakes is given up and the next one starts at once, as one that waits does.
//!
//! [`next_attempt`] is the schedule, pure; [`client_heal`] runs it against the network. A refusal
//! ends the heal at once: the server no longer holds the session, so the session ends as a dropped
//! one always did and its application signs in again. Every step is reported to the kernel
//! ([`super::heal_event`]).

use super::heal_attempt::{attempt_once, no_key_yet};
use super::heal_event::{wait_until, HealFailure, HealStep, LinkHealEvent};
use super::ReattachRefusal;
use crate::proto::link::{ManagedLinks, Millis};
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

/// Where a heal stands: carried over a resume sent ahead until its answer is read.
#[derive(Clone, Copy)]
pub(crate) struct HealProgress {
    dropped: Millis,
    pub(crate) attempt: u32,
    refused_unsealed: bool,
    /// The server refused a v2 reattach: a resume it then holds no key for ends the heal.
    refused_v2: bool,
}

/// What one attempt came to. One is made per attempt and matched where it returns.
#[allow(clippy::large_enum_variant)]
pub(super) enum Attempt<S> {
    Reattached(S),
    /// A v3 resume written ahead of its answer (`v3::zero_rtt`): the session runs on, and reads
    /// the answer first.
    Sent(S, super::v3::wire::ResumeBinding),
    /// Refused where the refusal is authenticated, or by this client itself: the heal ends.
    Refused(ReattachRefusal),
    /// Refused unsealed (v3): anyone in the path could have sent it, so it costs this path only.
    /// A second ends the heal (THREATS.md T5, R4).
    RefusedUnsealed(ReattachRefusal),
}

/// Why one attempt did not come to anything, as reported and as logged.
pub(crate) struct Failure {
    pub(super) reason: HealFailure,
    pub(super) err: NetworkError,
}

pub(super) fn failed(reason: HealFailure) -> impl FnOnce(NetworkError) -> Failure {
    move |err| Failure { reason, err }
}

/// Tells the session's kernel of one step of the heal. A kernel that is gone has nobody to tell.
pub(super) fn report<R: Ratchet, T: PlatformOps>(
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
    // A heal whose last attempt sent its resume ahead carries on from that attempt's answer.
    let mut carried = session.link.unanswered().take();
    let HealProgress {
        dropped,
        mut attempt,
        mut refused_unsealed,
        mut refused_v2,
    } = carried.as_ref().map_or(
        HealProgress {
            dropped: clock.now(),
            attempt: 0,
            refused_unsealed: false,
            refused_v2: false,
        },
        |unanswered| unanswered.progress,
    );
    let mut due = match carried {
        Some(_) => Some(clock.now()),
        None => next_attempt(links.policy(), dropped, dropped, 1),
    };
    let rebinder = session.session_manager.local_rebinder();
    let mut left = rebinder.left_behind(session.remote_peer);
    while let Some(at) = due {
        let answered = carried.take().map(|unanswered| unanswered.outcome);
        // A resume sent ahead and refused `SchemeMismatch` goes on as v2 at once (`no_key_yet`).
        let no_key = matches!(answered, Some(Ok(ReattachRefusal::SchemeMismatch)));
        let outcome = if let (Some(outcome), false) = (answered, no_key) {
            outcome.map(Attempt::RefusedUnsealed)
        } else {
            if !no_key {
                attempt += 1;
                citadel_io::tokio::select! {
                    () = clock.sleep_until(at) => {}
                    () = left.clone() => {}
                    _ = stopper.recv() => return None,
                }
            }
            left = rebinder.left_behind(session.remote_peer);
            let deadline = clock.now().after(links.policy().seal_deadline);
            let attempted = async {
                match no_key {
                    true => no_key_yet(session, &dial, cid, &token, &mut refused_v2).await,
                    false => attempt_once(session, &dial, cid, &token, &mut refused_v2).await,
                }
            };
            citadel_io::tokio::select! {
                outcome = attempted => outcome,
                () = clock.sleep_until(deadline) => Err(Failure {
                    reason: HealFailure::TimedOut,
                    err: NetworkError::msg("the reattach took longer than the seal deadline"),
                }),
                () = left.clone() => Err(Failure {
                    reason: HealFailure::Interrupted,
                    err: NetworkError::msg("this device's network changed during the reattach"),
                }),
                _ = stopper.recv() => return None,
            }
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
            Ok(Attempt::Sent(stream, binding)) => {
                let progress = HealProgress {
                    dropped,
                    attempt,
                    refused_unsealed,
                    refused_v2,
                };
                let pending = super::v3::zero_rtt::PendingResume { binding, progress };
                *session.link.pending() = Some(pending);
                return Some(stream);
            }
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

#[cfg(test)]
#[path = "heal_tests.rs"]
mod tests;
