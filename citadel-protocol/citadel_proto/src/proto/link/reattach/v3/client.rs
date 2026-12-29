//! What a v3 client keeps of its session's resumption, in memory only (F5): the server it resumes
//! under, the chain link it answers next, and the signing half of the session's resume key. Lost
//! with the process, as the session's ratchet is.

use super::chain::Challenge;
use super::given_up::{FrameDigest, GivenUp};
use super::transcript::SigningKey;
use super::wire::{ResumeBinding, ResumeMode, ResumeSigScheme};
use crate::proto::link::ResponderId;

pub(crate) struct ClientResume {
    pub(crate) server: ResponderId,
    /// The index of `link`.
    pub(crate) n: u64,
    pub(crate) link: Challenge,
    /// The ratchet version `link` was derived under: the server refuses a resume over it sealed
    /// under an earlier one.
    since: u32,
    pub(crate) scheme: ResumeSigScheme,
    pub(crate) signing: SigningKey,
    /// A link a rotation sent while a resume over this client's own was in flight, applied once
    /// none is (`rotation::client_applies_deferred`) unless the resume moved the chain past it.
    pub(crate) deferred: Option<DeferredLink>,
    /// The last resume sent over `link`: only its answer moves the chain.
    asked: Option<Asked>,
    /// Every resume made over `link`, by its frame's digest: the next one over it names them, and
    /// so does the acknowledgement of a link a rotation sent.
    made: GivenUp,
    /// Those made over the links rotations moved this client from, since a resume was last
    /// answered. A link's acknowledgement may never be read, so resumes over the link that
    /// followed name them too. Emptied when a resume is answered.
    earlier: GivenUp,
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
        (link, since): (Challenge, u32),
        scheme: ResumeSigScheme,
        signing: SigningKey,
    ) -> Self {
        Self {
            server,
            n: 0,
            link,
            since,
            scheme,
            signing,
            deferred: None,
            asked: None,
            made: GivenUp::default(),
            earlier: GivenUp::default(),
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
    /// would supersede the heal it depends on. Peer links have no such rule: a peer's Migrate does
    /// not depend on the path the heal is for.
    pub(crate) fn redialling(&self) -> bool {
        self.asked
            .is_some_and(|asked| asked.mode == ResumeMode::Redial)
    }

    /// The version a resume over the client's link is sealed under, when the session's latest usable
    /// one is `usable`. A rekey's link can be read before that rekey concludes here: its version is
    /// held then, and not yet usable for messages.
    pub(crate) fn seals_under(&self, usable: u32) -> u32 {
        usable.max(self.since)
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
            self.follow(b.epoch + 1, next, b.ratchet_version);
        }
        answered
    }

    /// What a resume over link `n` names, while it is the client's own: the resumes made over
    /// it so far, and before them those made over the links rotations moved the client from.
    /// `None` once the chain left it.
    pub(crate) fn made_over(&self, n: u64) -> Option<GivenUp> {
        (self.n == n).then(|| self.named())
    }

    fn named(&self) -> GivenUp {
        let mut named = self.earlier;
        self.made
            .digests()
            .iter()
            .for_each(|made| named.push(*made));
        named
    }

    /// A resume over the client's own link was made, its frame's digest `frame`.
    pub(crate) fn made(&mut self, frame: FrameDigest) {
        self.made.push(frame);
    }

    /// Link `n`, which a rotation sent, follows the client's own. What was made so far goes on
    /// being named over it.
    pub(crate) fn rotated(&mut self, n: u64, link: Challenge, version: u32) {
        let named = self.named();
        self.follow(n, link, version);
        self.earlier = named;
    }

    /// Link `n` follows the client's own, with nothing left to name.
    fn follow(&mut self, n: u64, link: Challenge, version: u32) {
        self.n = n;
        self.link = link;
        self.since = version;
        self.made = GivenUp::default();
        self.earlier = GivenUp::default();
        self.asked = None;
        self.deferred = self.deferred.filter(|deferred| deferred.n > n);
    }

    /// The link a rotation sent meanwhile, once no redial waits for its answer: applied before
    /// that, it would take the place of the one the server commits.
    pub(crate) fn take_deferred(&mut self) -> Option<DeferredLink> {
        match self.redialling() {
            true => None,
            false => self.deferred.take(),
        }
    }

    /// The session reattached without this chain (a v2 reattach): no answer is waited for.
    pub(crate) fn reattached(&mut self) {
        self.asked = None;
    }
}

#[cfg(test)]
#[path = "client_tests.rs"]
mod tests;
