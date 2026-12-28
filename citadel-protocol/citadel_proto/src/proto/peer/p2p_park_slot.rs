//! Whether a connection is parked (reattach v3, P2P.md §6.1): its peer's C2S session ended
//! involuntarily, so the server holds no relay route for it, and the connection waits up to the
//! node's reattach grace for the peer to resume it by proof. Nothing is sent while it is parked:
//! a frame relayed to a route the server no longer holds is lost, and the peer's ordered channel
//! would wait on it for good. Each park has its own generation, so the expiry of an earlier park
//! never ends a later one.
//!
//! Each wait has its bound. The resuming end stops waiting for an answer the moment the server
//! refuses to route its resume; the issuing end gives up a resume it answered that is not
//! confirmed within the seal deadline, and its park ends there instead of at the grace's end.

use crate::proto::remote::Ticket;
use citadel_io::tokio::sync::{oneshot, watch};
use citadel_io::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

pub(crate) struct ParkSlot {
    /// The generation of the current park, or `None` while the connection runs.
    parked: watch::Sender<Option<u64>>,
    /// The generation the latest park took: a park after a resume takes the next one too.
    latest: AtomicU64,
    // Native only: a browser neither resumes nor admits a parked link.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    /// Which of the pair's resumes this end takes part in (`link::p2p::crossed_resume`).
    resume: Mutex<Resume>,
    // Native only: a browser neither resumes nor admits a parked link.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    /// The issuing end: the attempt and ratchet version of the resume it answered, whose
    /// confirmation commits, and how many of this end's messages the resumer said it holds.
    answered_at: Mutex<Option<Answered>>,
    /// The generation of a park given up before its grace's end: its answered resume was never
    /// confirmed.
    given_up: watch::Sender<Option<u64>>,
}

/// The server's words when it does not route a step because the peer has no session that resumes
/// links; servers from `P2P_RESUME_SINCE` on send exactly these.
pub(crate) const PEER_ABSENT: &str = "the peer has no session that resumes links";

/// What the resuming end's wait ends with: the peer's answer, or why none will come.
pub(crate) type Answer = Result<Vec<u8>, Unanswered>;

/// Why a presented resume gets no answer.
// Native only: a browser neither resumes nor admits a parked link.
#[cfg_attr(target_family = "wasm", allow(dead_code))]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Unanswered {
    /// The server would not route it, for this reason.
    NotRouted(String),
    /// The peer has no session yet that could answer it.
    PeerAbsent,
    /// This end answered the peer's resume of the same link and withdrew its own
    /// (`link::p2p::crossed_resume`).
    Withdrawn,
}

// Native only: a browser neither resumes nor admits a parked link.
#[cfg_attr(target_family = "wasm", allow(dead_code))]
#[derive(Default)]
struct Resume {
    /// The resuming end: the ticket its resume was presented on, and where the peer's answer
    /// goes, or the server's refusal to route it (`link::p2p::resume_relayed`).
    own: Option<(Ticket, oneshot::Sender<Answer>)>,
    /// This end answers the peer's resume, so it presents none of its own.
    answers: bool,
}

// Native only: a browser neither resumes nor admits a parked link.
#[cfg_attr(target_family = "wasm", allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Answered {
    attempt: u64,
    version: u32,
    received: u64,
}

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for ParkSlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ParkSlot")
            .field("parked", &self.parked())
            .finish()
    }
}

impl Default for ParkSlot {
    fn default() -> Self {
        Self {
            parked: watch::Sender::new(None),
            latest: AtomicU64::new(0),
            resume: Mutex::new(Resume::default()),
            answered_at: Mutex::new(None),
            given_up: watch::Sender::new(None),
        }
    }
}

impl ParkSlot {
    /// Parks the connection, returning the new park's generation.
    pub(crate) fn park(&self) -> u64 {
        let generation = self.latest.fetch_add(1, Ordering::Relaxed) + 1;
        self.resume.lock().answers = false;
        let _ = self.parked.send_replace(Some(generation));
        generation
    }

    /// Ends the park, whichever it is: the connection runs again. `true` when it was parked.
    pub(crate) fn unpark(&self) -> bool {
        self.parked.send_replace(None).is_some()
    }

    /// The current park's generation.
    pub(crate) fn parked(&self) -> Option<u64> {
        *self.parked.borrow()
    }

    /// The current park's generation, as it changes (`peer::dead_link`).
    pub(crate) fn watch_parked(&self) -> watch::Receiver<Option<u64>> {
        self.parked.subscribe()
    }

    /// The resuming end waits here for the peer's answer to the resume it presents on `ticket`;
    /// a later wait replaces an earlier one. `None` when this end answers the peer's resume.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn await_answer(&self, ticket: Ticket) -> Option<oneshot::Receiver<Answer>> {
        let mut resume = self.resume.lock();
        if resume.answers {
            return None;
        }
        let (tx, rx) = oneshot::channel();
        resume.own = Some((ticket, tx));
        Some(rx)
    }

    /// The peer's answer arrived: `false` when no resume of this end waits for one.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn deliver_answer(&self, answer: Vec<u8>) -> bool {
        self.end_own_wait(Ok(answer))
    }

    /// The server refused to route the resume presented on `ticket`, for `why`: its wait ends at
    /// once. `false` when no resume waits on that ticket.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn refuse(&self, ticket: Ticket, why: String) -> bool {
        let waits_on = self.resume.lock().own.as_ref().map(|(on, _)| *on);
        if waits_on != Some(ticket) {
            return false;
        }
        self.end_own_wait(Err(if why == PEER_ABSENT {
            Unanswered::PeerAbsent
        } else {
            Unanswered::NotRouted(why)
        }))
    }

    /// Decides, by whether this end's own resume waits, whether it answers the peer's now. From
    /// a `true` on it presents none of its own, until the link is parked anew or it
    /// [`refuses`](Self::refused_the_peer_s).
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn answers_the_peer_s(&self, decide: impl FnOnce(bool) -> bool) -> bool {
        let mut resume = self.resume.lock();
        let answers = decide(resume.own.is_some());
        resume.answers |= answers;
        answers
    }

    /// What the peer presented was no resume of this link: this end's own goes on.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn refused_the_peer_s(&self) {
        self.resume.lock().answers = false;
    }

    /// Withdraws the resume this end presented: its wait ends now, and an answer that still
    /// comes finds no wait. `false` when none waited.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn withdraw(&self) -> bool {
        self.end_own_wait(Err(Unanswered::Withdrawn))
    }

    #[cfg(not(target_family = "wasm"))]
    fn end_own_wait(&self, with: Answer) -> bool {
        let own = self.resume.lock().own.take();
        own.is_some_and(|(_, waiting)| waiting.send(with).is_ok())
    }

    /// The issuing end answered `attempt`, sealed at `version`, whose resumer holds `received` of
    /// this end's messages.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn answered(&self, attempt: u64, version: u32, received: u64) {
        *self.answered_at.lock() = Some(Answered {
            attempt,
            version,
            received,
        });
    }

    /// The resume this end answered: its version and what its resumer holds, taken once, by its
    /// confirmation or by its seal deadline ([`Self::take_unconfirmed`]), whichever comes first.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_answered(&self) -> Option<(u32, u64)> {
        self.answered_at
            .lock()
            .take()
            .map(|answered| (answered.version, answered.received))
    }

    /// The seal deadline of the answered `attempt` passed: `true`, and the answer taken, when no
    /// confirmation took it first.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_unconfirmed(&self, attempt: u64) -> bool {
        let mut answered = self.answered_at.lock();
        if !answered.is_some_and(|answered| answered.attempt == attempt) {
            return false;
        }
        *answered = None;
        true
    }

    /// Gives up the current park: it ends now, not at its grace's end (`link::p2p::park`).
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn give_up(&self) {
        let _ = self.given_up.send_replace(self.parked());
    }

    /// Resolves once the park of `generation` is given up.
    pub(crate) async fn given_up(&self, generation: u64) {
        let mut given_up = self.given_up.subscribe();
        let _ = given_up.wait_for(|g| *g == Some(generation)).await;
    }

    /// Resolves once the connection is not parked.
    pub(crate) async fn running(&self) {
        let mut parked = self.parked.subscribe();
        // The sender lives as long as this slot, which the caller holds.
        let _ = parked.wait_for(Option::is_none).await;
    }
}

#[cfg(test)]
#[path = "p2p_park_slot_tests.rs"]
mod tests;
