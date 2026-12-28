//! The frames over a consumed link that a held session's server knows: each with the ratchet
//! version it was sealed under, and gone once the session holds that version no more. A frame
//! under a version no longer held is refused `OutsideWindow` before anything is looked up here
//! (`admit::judge`), so nothing dropped that way is missed.

use super::given_up::FrameDigest;
use std::collections::VecDeque;

/// The most given-up resumes a session's server keeps. Past it the oldest goes, and should that
/// frame arrive late the session ends: a full set falls back on the alarm, never away from it.
pub(super) const MAX_GIVEN_UP_KEPT: usize = 256;

#[derive(Default)]
pub(super) struct Known {
    /// Oldest first.
    frames: VecDeque<(FrameDigest, u32)>,
}

/// Constant-time equality.
pub(super) fn same(a: &[u8; 32], b: &[u8; 32]) -> bool {
    a.iter().zip(b).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
}

/// Whether `v` lies in `oldest..=latest + 1`, the versions a session holds or is moving to.
/// Versions wrap, so each is measured from `oldest`.
fn held(v: u32, oldest: u32, latest: u32) -> bool {
    v.wrapping_sub(oldest) <= latest.wrapping_sub(oldest).wrapping_add(1)
}

impl Known {
    pub(super) fn holds(&self, digest: &FrameDigest) -> bool {
        self.frames
            .iter()
            .fold(false, |found, (known, _)| found | same(known, digest))
    }

    /// Adds `digest`, sealed under `version` or an earlier one. With a `most`, the oldest go
    /// until it fits. Returns how many went.
    pub(super) fn add(&mut self, digest: FrameDigest, version: u32, most: Option<usize>) -> u64 {
        if self.holds(&digest) {
            return 0;
        }
        self.frames.push_back((digest, version));
        let over = most.map_or(0, |most| self.frames.len().saturating_sub(most));
        drop(self.frames.drain(..over));
        over as u64
    }

    /// Drops every frame sealed under a version outside `oldest..=latest + 1`.
    pub(super) fn keep_held(&mut self, oldest: u32, latest: u32) {
        self.frames
            .retain(|(_, version)| held(*version, oldest, latest));
    }

    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.frames.len()
    }
}

#[cfg(test)]
#[path = "excuses_tests.rs"]
mod tests;
