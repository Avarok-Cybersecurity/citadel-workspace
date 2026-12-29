//! The resumes a client says it gave up on, as its session comes to know them.

#[cfg(test)]
use super::ResumeTally;
use super::{Held, ResumeHolds};
use crate::proto::link::reattach::v3::given_up::GivenUp;
use crate::proto::link::reattach::v3::wire::LinkName;
use crate::proto::session_resume::ResumeToken;

impl ResumeHolds {
    /// The client counted the frame that carried link `n`: its predecessor retires, and the
    /// resumes its acknowledgement names (`given_up`, sealed under ratchet `version`) are known.
    pub(crate) fn acknowledged(
        &mut self,
        key: &LinkName,
        token: &ResumeToken,
        n: u64,
        (given_up, version): (&GivenUp, u32),
    ) {
        let Some(held) = self
            .held
            .get_mut(key)
            .filter(|held| held.token.same_as(token) && held.current.n == n)
        else {
            return;
        };
        held.previous = None;
        // The client holds this link, not the one an attempt over an earlier link was answered with.
        held.tentative = held.tentative.take().filter(|t| t.next_n > n);
        self.tally.evicted += held.names(given_up, version);
    }

    #[cfg(test)]
    pub(crate) fn tally(&self) -> ResumeTally {
        self.tally
    }

    /// `key`'s session, as one whose client signed in as `first_unknown` says.
    #[cfg(all(
        test,
        feature = "localhost-testing",
        feature = "multi-threaded",
        not(target_family = "wasm")
    ))]
    pub(crate) fn signed_in_as(&mut self, key: &LinkName, first_unknown: super::FirstUnknown) {
        if let Some(held) = self.held.get_mut(key) {
            held.first_unknown = first_unknown;
        }
    }

    /// How many frames `key`'s session knows as given up on.
    #[cfg(test)]
    pub(crate) fn named(&self, key: &LinkName) -> Option<usize> {
        self.held.get(key).map(|held| held.given_up.len())
    }
}

impl Held {
    /// The client named `given_up`, in a message sealed under ratchet `version`: each frame was
    /// sealed under that version or an earlier one. Returns how many frames the full set lost.
    pub(super) fn names(&mut self, given_up: &GivenUp, version: u32) -> u64 {
        let most = Some(crate::proto::link::reattach::v3::excuses::MAX_GIVEN_UP_KEPT);
        let evicted = given_up
            .digests()
            .iter()
            .map(|digest| self.given_up.add(*digest, version, most))
            .sum();
        if evicted > 0 {
            log::warn!(target: "citadel", "A session's set of given-up resumes is full: {evicted} went");
        }
        evicted
    }
}
