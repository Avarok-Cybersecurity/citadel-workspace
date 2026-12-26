//! A resume over a consumed link: which are refused as stale, and which are a second holder of
//! the session's keys.

use super::admit::scheme_key;
use super::{FirstUnknown, Held, Link, LinkKeys, ResumeHolds, ResumeTally};
use crate::proto::link::reattach::v3::frame::resume_digest;
use crate::proto::link::reattach::v3::given_up::FrameDigest;
use crate::proto::link::reattach::v3::wire::{Resume, ResumeRefusal};

/// The frame's digest, as its client took it. A frame that has none is refused, never looked up
/// under another's.
pub(super) fn digest(frame: &Resume) -> Result<FrameDigest, ResumeRefusal> {
    resume_digest(frame).map_err(|_| ResumeRefusal::ProofInvalid)
}

impl ResumeHolds {
    /// A resume over a consumed link. A frame this session committed, or one its client named as
    /// given up on, is refused as stale. Any other whose proof opens and verifies was made by a
    /// second holder of the session's keys.
    pub(super) fn judge_consumed(
        held: &mut Held,
        frame: &Resume,
        keys: &mut impl LinkKeys,
        tally: &mut ResumeTally,
    ) -> Result<Link, ResumeRefusal> {
        let b = frame.binding;
        let key = scheme_key(held, frame)?;
        let digest = digest(frame)?;
        if held.committed.holds(&digest) {
            return Err(ResumeRefusal::StaleAttempt);
        }
        if held.given_up.holds(&digest) {
            tally.excused += 1;
            log::info!(target: "citadel", "A resume its client had given up on arrived late and was refused; {} so far", tally.excused);
            return Err(ResumeRefusal::StaleAttempt);
        }
        if !keys.holds(b.ratchet_version) {
            return Err(ResumeRefusal::OutsideWindow);
        }
        if !keys.opens(None) || !keys.verifies(key) {
            return Err(ResumeRefusal::UnknownEpoch);
        }
        if held.first_unknown == FirstUnknown::Warning {
            held.first_unknown = FirstUnknown::Theft;
            let _ = held.given_up.add(digest, b.ratchet_version, None);
            tally.warned += 1;
            log::warn!(target: "citadel", "A client that names no resume it gave up on proved itself over a consumed link: refused this once in its session; {} so far", tally.warned);
            return Err(ResumeRefusal::StaleAttempt);
        }
        Err(ResumeRefusal::TheftSuspected)
    }
}
