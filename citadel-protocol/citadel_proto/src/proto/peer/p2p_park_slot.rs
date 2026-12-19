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

pub(crate) struct ParkSlot {
    /// The generation of the current park, or `None` while the connection runs.
    parked: watch::Sender<Option<u64>>,
    // Native only: a browser neither resumes nor admits a parked link.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    /// The resuming end: the ticket its resume was presented on, and where the peer's answer
    /// goes, or the server's refusal to route it (`link::p2p::resume_relayed`).
    answer: Mutex<Option<(Ticket, oneshot::Sender<Answer>)>>,
    // Native only: a browser neither resumes nor admits a parked link.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    /// The issuing end: the attempt and ratchet version of the resume it answered, whose
    /// confirmation commits, and how many of this end's messages the resumer said it holds.
    answered_at: Mutex<Option<Answered>>,
    /// The generation of a park given up before its grace's end: its answered resume was never
    /// confirmed.
    given_up: watch::Sender<Option<u64>>,
}

/// What the resuming end's wait ends with: the peer's answer, or why the server would not route
/// the resume.
pub(crate) type Answer = Result<Vec<u8>, String>;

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
            answer: Mutex::new(None),
            answered_at: Mutex::new(None),
            given_up: watch::Sender::new(None),
        }
    }
}

impl ParkSlot {
    /// Parks the connection, returning the new park's generation.
    pub(crate) fn park(&self) -> u64 {
        let mut generation = 0;
        self.parked.send_modify(|parked| {
            generation = parked.map_or(1, |g| g + 1);
            *parked = Some(generation);
        });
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
    /// a later wait replaces an earlier one.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn await_answer(&self, ticket: Ticket) -> oneshot::Receiver<Answer> {
        let (tx, rx) = oneshot::channel();
        *self.answer.lock() = Some((ticket, tx));
        rx
    }

    /// The peer's answer arrived: `false` when no resume of this end waits for one.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn deliver_answer(&self, answer: Vec<u8>) -> bool {
        self.answer
            .lock()
            .take()
            .is_some_and(|(_, waiting)| waiting.send(Ok(answer)).is_ok())
    }

    /// The server refused to route the resume presented on `ticket`, for `why`: its wait ends at
    /// once. `false` when no resume waits on that ticket.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn refuse(&self, ticket: Ticket, why: String) -> bool {
        let mut answer = self.answer.lock();
        if !answer
            .as_ref()
            .is_some_and(|(waits_on, _)| *waits_on == ticket)
        {
            return false;
        }
        answer
            .take()
            .is_some_and(|(_, waiting)| waiting.send(Err(why)).is_ok())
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
