//! The volunteer part of a pair the link manager does not run: one end is a browser, or Legacy,
//! so both ends run the campaign (`p2p_campaign`). A browser's pairs are all of this kind, and
//! without it a browser could never forward, nor a native node use a browser as its volunteer.
//!
//! Both ends decide alike, from the same two versions (`takes_part`), so either both serve the
//! pair's control topic and frame its WebRTC routes, or neither does. The link goes into the
//! pair's volunteer slot before any route is tried, so the first route is already framed.
//! The part is its own task: it lives while the pair does (`pair::serve` stops once the pair's
//! cell closes), not only while the campaign is upgrading it.

use std::sync::Arc;

use citadel_io::tokio::sync::watch;
use netbeam::sync::network_endpoint::NetworkEndpoint;

use super::hubs::{VolunteerHub, VolunteerHubs};
use super::link::VolunteerLink;
use super::pair::serve;
use crate::proto::peer::p2p_path::P2pPathCell;

type HubSlot = watch::Receiver<Option<Arc<VolunteerHub>>>;

/// The session's hub slot and the peer's version, for a pair whose ends both take part; nothing
/// for any other pair.
pub(crate) struct BesideCampaign {
    hubs: Option<(HubSlot, Option<u32>)>,
}

impl BesideCampaign {
    /// `both_take_part` is [`takes_part`](super::pair::takes_part) of `peer_version`, as both ends compute it.
    pub(crate) fn of(
        hubs: &VolunteerHubs,
        session_cid: Option<u64>,
        peer_version: Option<u32>,
        both_take_part: bool,
    ) -> Self {
        let hubs = session_cid
            .filter(|_| both_take_part)
            .map(|cid| hubs.subscribe(cid));
        Self {
            hubs: hubs.map(|hubs| (hubs, peer_version)),
        }
    }

    /// Starts the pair's volunteer part over its coordination endpoint `app`, if it takes part.
    pub(crate) fn spawn(self, app: &NetworkEndpoint, cell: &P2pPathCell, peer: u64) {
        let Some((hubs, peer_version)) = self.hubs else {
            return;
        };
        let (link, ends) = VolunteerLink::new();
        *cell.volunteer_slot().link.lock() = Some(link);
        let (app, cell) = (app.clone(), cell.clone());
        spawn!(async move { serve(&app, hubs, peer, peer_version, cell, ends).await });
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "beside_campaign_tests.rs"]
mod tests;
