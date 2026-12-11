//! The server's word that an account's device listing changed (citadel-multipath
//! `server::notice`): the account's rosters fetch that listing now, rather than at the next
//! refresh, and admit it as any other (kernel/multipath/admission.rs). A device the newly
//! admitted listing revokes or no longer names leaves the roster, which withdraws every copy
//! still queued for it (roster.rs).

use super::registry::IlmRegistry;
use citadel_multipath::server::ListingChanged;
use citadel_sdk::logging::warn;

impl IlmRegistry {
    /// Reads what the server just sent session `cid`; returns whether the frame goes on to the
    /// session's windows. A listing notice stops here, hosted or not: no window reads it.
    pub(crate) fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
        match ListingChanged::decode(frame) {
            None => true,
            Some(Err(e)) => {
                warn!(target: "citadel", "[ILM-ROSTER] {cid}: an unreadable listing notice: {e:?}");
                false
            }
            Some(Ok(notice)) => {
                if let Some(host) = self.get(cid) {
                    host.rosters().listing_changed(notice.cid.0);
                }
                false
            }
        }
    }

    /// Session `cid`'s link to its server came up, new or reconnected.
    pub(crate) fn link_up(&self, cid: u64) {
        if let Some(host) = self.get(cid) {
            host.rosters().session_began();
        }
    }
}
