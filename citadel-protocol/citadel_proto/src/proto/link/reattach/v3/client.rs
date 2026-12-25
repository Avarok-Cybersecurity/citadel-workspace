//! What a v3 client keeps of its session's resumption, in memory only (F5): the server it resumes
//! under, the chain link it answers next, and the signing half of the session's resume key. Lost
//! with the process, as the session's ratchet is.

use super::chain::Challenge;
use super::transcript::SigningKey;
use super::wire::{ResumeBinding, ResumeMode, ResumeSigScheme};
use crate::proto::link::ResponderId;

pub(crate) struct ClientResume {
    pub(crate) server: ResponderId,
    /// The index of `link`.
    pub(crate) n: u64,
    pub(crate) link: Challenge,
    pub(crate) scheme: ResumeSigScheme,
    pub(crate) signing: SigningKey,
    /// A link a rotation sent while this client's Migrate was in flight, applied once it ended
    /// (`rotation::client_migrate_ended`).
    pub(crate) deferred: Option<DeferredLink>,
    /// The last resume sent over `link`: only its answer moves the chain.
    asked: Option<Asked>,
}

/// A resume whose answer is waited for.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
struct Asked {
    attempt: u64,
    mode: ResumeMode,
}

/// A `RESUME_CHALLENGE`'s inputs: link `n`'s randomness `r`, opened under ratchet `version`.
#[derive(Copy, Clone, Debug)]
pub(crate) struct DeferredLink {
    pub(crate) n: u64,
    pub(crate) r: [u8; 32],
    pub(crate) version: u32,
}

impl ClientResume {
    pub(crate) fn new(
        server: ResponderId,
        link: Challenge,
        scheme: ResumeSigScheme,
        signing: SigningKey,
    ) -> Self {
        Self {
            server,
            n: 0,
            link,
            scheme,
            signing,
            deferred: None,
            asked: None,
        }
    }

    /// The link a new resume answers, and its attempt, drawn from `attempts` under the same lock:
    /// it supersedes the one before, as it does at the server, which keeps one attempt.
    pub(crate) fn ask(
        &mut self,
        mode: ResumeMode,
        attempts: impl FnOnce() -> u64,
    ) -> (u64, u64, Challenge) {
        let attempt = attempts();
        self.asked = Some(Asked { attempt, mode });
        (attempt, self.n, self.link)
    }

    /// Whether a redial waits for its answer: a C2S session then has no other path, and a Migrate
    /// would supersede the heal it depends on.
    pub(crate) fn redialling(&self) -> bool {
        self.asked
            .is_some_and(|asked| asked.mode == ResumeMode::Redial)
    }

    /// The link `b` answered, while `b` is the resume waited for; `None` once a later one, or a
    /// move of the chain, superseded it.
    pub(crate) fn answered(&self, b: &ResumeBinding) -> Option<Challenge> {
        let waited = self.asked.is_some_and(|asked| asked.attempt == b.attempt);
        (waited && self.n == b.epoch).then_some(self.link)
    }

    /// The resume `b` was answered: the chain moves to `next`. `false`, and nothing changes, when
    /// `b` was superseded ([`Self::answered`]).
    pub(crate) fn advance(&mut self, b: &ResumeBinding, next: Challenge) -> bool {
        let answered = self.answered(b).is_some();
        if answered {
            self.follow(b.epoch + 1, next);
        }
        answered
    }

    /// Link `n`, which a rotation sent, follows the client's own.
    pub(crate) fn follow(&mut self, n: u64, link: Challenge) {
        self.n = n;
        self.link = link;
        self.asked = None;
    }

    /// The session reattached without this chain (a v2 reattach): no answer is waited for.
    pub(crate) fn reattached(&mut self) {
        self.asked = None;
    }
}

#[cfg(test)]
#[path = "client_tests.rs"]
mod tests;
