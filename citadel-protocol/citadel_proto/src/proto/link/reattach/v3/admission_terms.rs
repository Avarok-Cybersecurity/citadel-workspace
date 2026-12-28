//! What admission is given and what it gives back: a session's resume key, its keys as the rule
//! asks for them, what a commit installs, the rule for a client that names nothing, and the
//! totals kept.

use crate::proto::link::reattach::v3::chain::Challenge;
use crate::proto::link::reattach::v3::wire::ResumeSigScheme;

/// A session's registered resume key, as its client's `RESUME_KEY` carries it.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct ResumeKey {
    pub(crate) scheme: ResumeSigScheme,
    pub(crate) verifying: Vec<u8>,
}

/// What admission asks of the held session's keys, in cost order.
pub(crate) trait LinkKeys {
    /// The server's latest usable ratchet version, `L`.
    fn latest(&self) -> u32;
    /// The oldest ratchet version still held.
    fn oldest(&self) -> u32;
    /// Whether ratchet version `v` is still held.
    fn holds(&self, v: u32) -> bool;
    /// Whether the proof opens under the frame's version: to exactly the transcript over `link`
    /// when it is known, or at all for a link no longer kept.
    fn opens(&mut self, link: Option<&Challenge>) -> bool;
    /// Whether the signature verifies under `key`.
    fn verifies(&mut self, key: &ResumeKey) -> bool;
}

/// What the first valid proof over a consumed link that a session's server does not know means.
/// Fixed when the chain is issued, by the protocol version its client signed in with, never by
/// anything a resume says: a resume carries no version, so a copy of a session cannot choose.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum FirstUnknown {
    /// A second holder of the session's keys, as every later one is.
    Theft,
    /// The client signed in before `GIVEN_UP_SINCE` and names nothing, so one frame it gave up
    /// on, arriving late, would end its session. The first such proof is refused, counted and
    /// known from then on, once in the session's whole life: no commit and no new link earns a
    /// second. This is for accidents only. It keeps nobody out who holds two frames back, and a
    /// copy that is behind and tries once is refused without the session ending. It is unused
    /// once the oldest admitted protocol version is `GIVEN_UP_SINCE`, and goes then.
    Warning,
}

/// Totals over every session held here. Each only grows, and none names a session.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct ResumeTally {
    /// Late frames refused because their client had named them.
    pub(crate) excused: u64,
    /// First unknown proofs from clients that name nothing ([`FirstUnknown::Warning`]).
    pub(crate) warned: u64,
    /// Named frames dropped because a session's set was full.
    pub(crate) evicted: u64,
}

/// What a commit installs, made only once a resume has passed every check.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Pending {
    /// `H(confirm_nonce)`: the commit must present it.
    pub(crate) confirm: [u8; 32],
    /// The next link, derived from the one this resume answers (CRYPTO.md §3).
    pub(crate) next: Challenge,
    /// The server's `L` when the next link is issued.
    pub(crate) latest: u32,
}
