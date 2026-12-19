//! A P2P link's outbound feed outliving the C2S session it was made on (reattach v3, P2P.md §6.2).
//! A link's ratchet manager hands what it seals to a hop (`session_unsent::forward_to_sender`)
//! bound to its session. When that session ends involuntarily and the link resumes by proof, the
//! hop does not end the feed: it hands the feed's receiver and its send credit over here, unread
//! and open, so the next session of the same account takes the link up with everything the
//! application sent meanwhile still queued, in order.

use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::send_credit::{RatchetOut, SendCredit};
use citadel_io::tokio::sync::mpsc::UnboundedReceiver;
use citadel_io::tokio::sync::watch;
use citadel_io::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// The feed's receiving end and its credit, as the hop held them. A browser hands a feed over
/// but never takes one up: it carries no link to a next session.
#[cfg_attr(target_family = "wasm", allow(dead_code))]
pub(crate) struct CarriedFeed {
    pub(crate) from_ratchet: UnboundedReceiver<RatchetOut>,
    pub(crate) credit: Arc<SendCredit>,
}

/// Where a link's hop hands its feed over, and what decides whether it does.
#[derive(Clone)]
pub(crate) struct FeedCarry {
    /// The session's flag (`CitadelSession::ended_involuntarily`), read when it stops.
    involuntary: Arc<AtomicBool>,
    path: P2pPathCell,
    slot: Arc<Mutex<Option<CarriedFeed>>>,
    /// Set once the hop handed the feed over.
    handed: watch::Sender<bool>,
}

impl FeedCarry {
    pub(crate) fn new(involuntary: Arc<AtomicBool>, path: P2pPathCell) -> Self {
        Self {
            involuntary,
            path,
            slot: Default::default(),
            handed: watch::Sender::new(false),
        }
    }

    /// The same link's carry, for the session that takes it up.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn rebound(&self, involuntary: Arc<AtomicBool>) -> Self {
        Self::new(involuntary, self.path.clone())
    }

    /// Whether the hop, its session stopped, hands the feed over rather than ending it.
    pub(crate) fn applies(&self) -> bool {
        self.involuntary.load(Ordering::SeqCst) && self.path.resumes_by_proof()
    }

    pub(crate) fn hand_over(&self, feed: CarriedFeed) {
        *self.slot.lock() = Some(feed);
        let _ = self.handed.send_replace(true);
    }

    /// The feed, once the hop handed it over.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) async fn take(&self) -> Option<CarriedFeed> {
        let mut handed = self.handed.subscribe();
        handed.wait_for(|handed| *handed).await.ok()?;
        self.slot.lock().take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Control: hand over regardless of the flag, and the deliberate stop carries.
    #[test]
    fn only_an_involuntary_end_of_a_resumable_link_carries() {
        let involuntary = Arc::new(AtomicBool::new(false));
        let carry = FeedCarry::new(involuntary.clone(), P2pPathCell::server_relayed());
        assert!(!carry.applies(), "a deliberate stop carried");
        involuntary.store(true, Ordering::SeqCst);
        // The cell resumes by proof only once both offers were exchanged: none were here.
        assert!(
            !carry.applies(),
            "a link that does not resume by proof carried"
        );
    }
}
