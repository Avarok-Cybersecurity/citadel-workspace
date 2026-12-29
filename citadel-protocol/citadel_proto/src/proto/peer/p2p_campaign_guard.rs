//! What a campaign holds while it runs, and which campaign may speak for the path's work.

use super::P2pPathCell;
use std::sync::atomic::Ordering;

/// Holds a connection's campaign open: `upgrading` reads `true` from [`Self::start`] until this is
/// dropped, however the campaign task exits (completion, cancellation, or abort), so
/// [`P2pPathCell::ensure_direct`] can never wait on a campaign that is gone.
pub(crate) struct CampaignEndGuard(P2pPathCell);

impl CampaignEndGuard {
    pub(crate) fn start(cell: P2pPathCell) -> Self {
        let mut campaign = 0;
        cell.publish(|shared, status| {
            shared.campaigns.fetch_add(1, Ordering::AcqRel);
            campaign = shared.begun.fetch_add(1, Ordering::AcqRel) + 1;
            status.upgrading = !status.closed && !status.is_p2p();
        });
        Self(P2pPathCell(cell.0, campaign))
    }

    /// The path cell as this campaign's: only the latest campaign's says whether work is under way.
    pub(crate) fn cell(&self) -> &P2pPathCell {
        &self.0
    }
}

impl Drop for CampaignEndGuard {
    fn drop(&mut self) {
        let cell = &self.0;
        cell.publish(|shared, status| {
            // The last one to end leaves no work, whichever it is: a route that ended after the
            // latest campaign did counts the replaced one that was still alive.
            let left = shared.campaigns.fetch_sub(1, Ordering::AcqRel) - 1;
            status.upgrading &= left > 0 && !cell.is_latest();
        });
    }
}

impl P2pPathCell {
    /// Whether no campaign began after this handle's. Read inside the watch's modify closure.
    fn is_latest(&self) -> bool {
        self.0.begun.load(Ordering::Acquire) == self.1
    }

    /// This handle's campaign gave up upgrading (its retry budget is spent) but may still be
    /// alive. One that a later campaign replaced says nothing: the later one's work goes on.
    pub(crate) fn stop_upgrading(&self) {
        self.publish(|_, status| status.upgrading &= !self.is_latest());
    }

    /// This handle's campaign is about to retry after a fall-back, unless a later one replaced it.
    pub(crate) fn resume_upgrading(&self) {
        self.publish(|shared, status| {
            let alive = shared.campaigns.load(Ordering::Acquire) > 0;
            status.upgrading |= alive && self.is_latest() && !status.closed;
        });
    }
}
