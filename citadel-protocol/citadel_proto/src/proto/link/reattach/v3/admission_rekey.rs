//! A rekey's move of a held session's chain, and the freeze an admitted Migrate holds it under.

use super::{Link, ResumeHolds};
use crate::proto::link::reattach::v3::chain::Challenge;
use crate::proto::link::reattach::v3::wire::LinkName;
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;

impl ResumeHolds {
    /// The current link, the unacknowledged previous one, and whether a rekey is held (for the
    /// two-node rig's tests, which build only multi-threaded).
    #[cfg(all(
        test,
        feature = "localhost-testing",
        feature = "multi-threaded",
        not(target_family = "wasm")
    ))]
    pub(crate) fn chain(&self, key: &LinkName) -> Option<(u64, Option<u64>, bool)> {
        let held = self.held.get(key)?;
        Some((
            held.current.n,
            held.previous.map(|l| l.n),
            held.rotation_held,
        ))
    }

    /// A rekey landed at `latest`, at `now`: the next link is `derive(n + 1, c_n)`. The current
    /// one stays acceptable until the client acknowledges its successor, and until then no further
    /// link is issued: an honest client is never more than one link behind, so one two back is
    /// theft. While an admitted Migrate freezes the chain, the rekey is held instead: it neither
    /// moves the chain nor drops the Migrate ([`Self::take_held_rotation`]).
    pub(crate) fn rotate(
        &mut self,
        key: &LinkName,
        token: &ResumeToken,
        (latest, now): (u32, Millis),
        derive: impl FnOnce(u64, &Challenge) -> Challenge,
    ) -> Option<u64> {
        let held = self.of(key, token).filter(|held| held.previous.is_none())?;
        let frozen = held
            .tentative
            .as_ref()
            .filter(|t| !t.abandoned)
            .and_then(|t| t.frozen_until);
        if frozen.is_some_and(|until| now < until) {
            held.rotation_held = true;
            return None;
        }
        held.rotation_held = false;
        let n = held.current.n + 1;
        held.previous = Some(held.current);
        held.current = Link {
            n,
            c: derive(n, &held.current.c),
            issued_at: latest,
        };
        // Its confirmation is not taken any more, but its client may have read the answer.
        if let Some(t) = held.tentative.as_mut() {
            t.abandoned = true;
        }
        Some(n)
    }

    /// Whether a rekey was held by a Migrate's freeze, which ended (commit or abandonment).
    pub(crate) fn take_held_rotation(&mut self, key: &LinkName) -> bool {
        let held = self.held.get_mut(key);
        held.is_some_and(|held| std::mem::take(&mut held.rotation_held))
    }
}
