//! Two ends that both carried a link to their next sessions both present its resume. One resume
//! is enough, and two that both commit move the link's chain twice. So an end that is asked to
//! answer a resume while its own is unanswered settles it by rule:
//!
//! - with a peer from `PEER_RESUME_SAFE_SINCE` on, the higher CID answers the peer's resume and
//!   withdraws its own, and the lower CID waits for that answer. Its own resume may have come
//!   before the peer had taken the link up, and gets none then: after
//!   [`THE_PEER_ANSWERS_WITHIN`] it answers the peer's and withdraws its own;
//! - with an earlier peer, or one whose version this end does not hold, this end answers and
//!   withdraws its own whatever the CIDs: an earlier end answers every resume it is presented
//!   and waits out its own, so only its resume can complete.
//!
//! Pure: the caller reads the state and does the sending.

use crate::constants::{protocol_version_at_least, PEER_RESUME_SAFE_SINCE};
use std::time::Duration;

/// How long the lower CID waits for the peer's answer to its own resume before it answers the
/// peer's: several round trips through the server, and well inside the stage timeout the peer
/// waits for its answer.
pub(crate) const THE_PEER_ANSWERS_WITHIN: Duration = Duration::from_secs(3);

/// What an end does with a resume the peer presents for a link it holds parked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Crossed {
    /// Answers it and, if it admits it, withdraws its own, if it presented one.
    Answer,
    /// Leaves it for now: the peer answers this end's, or this end answers it later.
    AnswerLater,
}

/// `presenting`: this end's own resume of the link waits for its answer. `peer_version`: the
/// version the peer signed in the link's key exchange.
pub(crate) fn settle(
    presenting: bool,
    this_cid: u64,
    peer_cid: u64,
    peer_version: Option<u32>,
) -> Crossed {
    let peer_settles = protocol_version_at_least(peer_version, PEER_RESUME_SAFE_SINCE);
    if !presenting || !peer_settles || this_cid > peer_cid {
        Crossed::Answer
    } else {
        Crossed::AnswerLater
    }
}

/// Whether a resume that failed ends the link: only while the link is in the park the resume
/// began in. A link that runs again, or was parked anew since, is another resume's.
pub(crate) fn failure_ends_the_link(began_in: Option<u64>, parked_now: Option<u64>) -> bool {
    began_in == parked_now
}

#[cfg(test)]
mod tests {
    use super::*;
    use embedded_semver::prelude::*;

    fn version(of: (u8, u8, u8)) -> Option<u32> {
        Semver::new(of.0 as _, of.1 as _, of.2 as _).to_u32().ok()
    }

    fn before() -> Option<u32> {
        let (major, minor, patch) = PEER_RESUME_SAFE_SINCE;
        version((major, minor, patch - 1))
    }

    #[test]
    fn an_end_that_presented_nothing_answers() {
        for peer in [version(PEER_RESUME_SAFE_SINCE), before(), None] {
            assert_eq!(settle(false, 1, 2, peer), Crossed::Answer);
            assert_eq!(settle(false, 2, 1, peer), Crossed::Answer);
        }
    }

    #[test]
    fn of_two_ends_that_settle_exactly_one_answers_at_once() {
        let peer = version(PEER_RESUME_SAFE_SINCE);
        assert_eq!(settle(true, 2, 1, peer), Crossed::Answer);
        assert_eq!(settle(true, 1, 2, peer), Crossed::AnswerLater);
    }

    #[test]
    fn with_an_earlier_peer_this_end_answers_whatever_the_cids() {
        for peer in [before(), None] {
            assert_eq!(settle(true, 2, 1, peer), Crossed::Answer);
            assert_eq!(settle(true, 1, 2, peer), Crossed::Answer);
        }
    }

    #[test]
    fn a_failed_resume_ends_only_the_park_it_began_in() {
        assert!(failure_ends_the_link(Some(1), Some(1)));
        assert!(!failure_ends_the_link(Some(1), Some(2)), "parked anew");
        assert!(!failure_ends_the_link(Some(1), None), "runs again");
        assert!(failure_ends_the_link(None, None));
    }
}
