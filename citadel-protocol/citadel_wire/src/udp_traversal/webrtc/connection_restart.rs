//! What a [`Connection`] does when its device has moved to another network.

use std::io;
use std::time::Instant;

use str0m::change::SdpPendingOffer;
use str0m::Candidate;

use super::connection::Connection;

impl Connection {
    pub(super) fn at(&mut self, now: Instant) {
        self.now = now;
    }

    /// This end listens at `candidates` now, and nowhere it did before.
    pub(super) fn moved(&mut self, candidates: Vec<Candidate>) {
        for gone in std::mem::replace(&mut self.local, candidates) {
            self.rtc.direct_api().invalidate_candidate(&gone);
        }
        self.route.left();
        for candidate in &self.local {
            self.route.offered(candidate);
            self.rtc.add_local_candidate(candidate.clone());
        }
    }

    pub(super) fn restart_offer(&mut self) -> io::Result<(String, SdpPendingOffer)> {
        let mut changes = self.rtc.sdp_api();
        let _ = changes.ice_restart(true);
        let (offer, pending) = changes
            .apply()
            .ok_or_else(|| io::Error::other("the WebRTC offer has nothing in it"))?;
        Ok((offer.to_sdp_string(), pending))
    }
}
