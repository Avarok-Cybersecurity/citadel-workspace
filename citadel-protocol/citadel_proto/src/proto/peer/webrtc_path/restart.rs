//! A pair whose device changed its network finds its peer again on the connection it has. The
//! addresses the two ends met at are gone, but the server still reaches both: they exchange new
//! descriptions over their coordination endpoint, ICE starts again on the connection as it
//! stands, and its DTLS, its channels, and what the calls hold on them never end.
//!
//! Either end asks ([`RestartAsk`](super::restart_ask::RestartAsk)): the one whose network
//! changed, or one that hears nothing. Both then take part, and the pair's initiator always
//! offers, so two asks at once are one exchange. Every path of the pair starts again in it, its
//! warm standby too: they were all on the network that is gone.
//!
//! The endpoint is sealed under the pair's session, and a description is used only on the path
//! whose peer presented the certificate it names. So a restarted path is the path that was
//! proven ([`proof`](super::proof)) and needs no new proof.

use std::convert::Infallible;

use citadel_crypt::ratchets::Ratchet;
use citadel_wire::udp_traversal::webrtc_types::certificate;
use futures::future::join_all;
use netbeam::sync::network_endpoint::NetworkEndpoint;

use super::end::SessionDescription;
use super::restart_link::{RestartLink, RestartStep};
use super::transports::PathTransport;
use crate::constants::{protocol_version_at_least, PROTOCOL_VERSION, WEBRTC_RESTART_SINCE};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::wall_clock::wall_clock;
use crate::proto::peer::coordination::{WEBRTC_RESTART, WEBRTC_RESTART_STEP};
use crate::proto::peer::p2p_ice_plan::{ice_plan, IcePlan};
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::p2p_plan::P2pPlan;
use crate::proto::peer::p2p_standby_open::standby_plan;
use crate::proto::session::{CitadelSession, WeakSession};

/// The most paths a pair has: its route, a standby, and one held to move back onto
/// ([`CarriedAs`](super::CarriedAs)). A peer that offers more is not followed further.
const MOST_PATHS: usize = 3;

/// Whether this pair starts ICE again at all: it speaks WebRTC and both ends are at the release
/// that does. The same on both ends, so neither waits on an exchange the other never makes.
fn restarts_between(transport: &PathTransport, own: Option<u32>, peer: Option<u32>) -> bool {
    matches!(transport, PathTransport::WebRtc { .. })
        && [own, peer]
            .into_iter()
            .all(|version| protocol_version_at_least(version, WEBRTC_RESTART_SINCE))
}

/// What a path may use when it starts again, of what the pair's plan allows now.
fn ice_for(plan: &P2pPlan, relay_only: bool) -> Option<IcePlan> {
    match relay_only {
        true => ice_plan(&standby_plan(plan)?, wall_clock()),
        false => ice_plan(plan, wall_clock()),
    }
}

/// The paths to `peer_cid` that can start again now.
pub(crate) fn links_to<R: Ratchet, T: PlatformOps>(
    session: &WeakSession<R, T>,
    peer_cid: u64,
) -> Vec<RestartLink> {
    let Some(session) = CitadelSession::upgrade_weak(session) else {
        return vec![];
    };
    let state = inner_state!(session.state_container);
    let endpoint = state
        .active_virtual_connections
        .get(&peer_cid)
        .and_then(|vconn| vconn.endpoint_container.as_ref());
    let links = endpoint
        .into_iter()
        .flat_map(|endpoint| &endpoint.direct_probe);
    links.filter_map(|link| link.restart.clone()).collect()
}

/// Finds out at once whether the session behind a pair still reaches the server.
pub(crate) fn look_from<R: Ratchet, T: PlatformOps>(session: &WeakSession<R, T>) {
    if let Some(session) = CitadelSession::upgrade_weak(session) {
        crate::proto::link::server_look::look_at_server(&session);
    }
}

/// One end of a pair that starts ICE again.
pub(crate) struct Restarts<'a, P, L, S> {
    pub(crate) app: &'a NetworkEndpoint,
    pub(crate) cell: &'a P2pPathCell,
    pub(crate) peer_cid: u64,
    /// This end is the pair's initiator.
    pub(crate) offers: bool,
    /// The plan as it stands, with the newest relay credentials.
    pub(crate) plan: P,
    /// The pair's paths as they are now.
    pub(crate) links: L,
    /// Finds out at once whether this end still reaches the server.
    pub(crate) look_at_server: S,
}

impl<P: Fn() -> P2pPlan, L: Fn() -> Vec<RestartLink>, S: Fn()> Restarts<'_, P, L, S> {
    /// Takes part in every restart until the connection ends. Never returns.
    pub(crate) async fn carry(
        self,
        transport: &PathTransport,
        peer_protocol_version: Option<u32>,
    ) -> Infallible {
        if restarts_between(transport, Some(*PROTOCOL_VERSION), peer_protocol_version) {
            while let Ok(()) = self.once().await {}
            log::warn!(target: "citadel", "[WebRTC P2P] peer {} can no longer be asked to look for this end again", self.peer_cid);
        }
        std::future::pending().await
    }

    async fn once(&self) -> Result<(), anyhow::Error> {
        let ask = self.cell.move_slot().restart();
        let _ = self.app.on(WEBRTC_RESTART).net_select(ask.asked()).await?;
        ask.under_way();
        let (links, plan) = ((self.links)(), (self.plan)());
        ask.answered();
        // Whoever asked, the path is dead for one of the two, and the server link may be too.
        (self.look_at_server)();
        let ended = match self.offers {
            true => self.offer_all(&links, &plan).await,
            false => self.answer_all(&links, &plan).await,
        };
        ask.ended();
        ended
    }

    async fn offer_all(&self, links: &[RestartLink], plan: &P2pPlan) -> Result<(), anyhow::Error> {
        let steps = self.app.on(WEBRTC_RESTART_STEP);
        let (mut offered, mut offers) = (Vec::new(), Descriptions::new());
        let made = join_all(links.iter().map(|link| offer(link, plan))).await;
        for (link, offer) in links.iter().zip(made) {
            if offer.is_some() {
                offered.push(link);
                offers.push(offer);
            }
        }
        log::info!(target: "citadel", "[WebRTC P2P] looking for peer {} again on {} path(s)", self.peer_cid, offered.len());
        let _: Descriptions = steps.sync_exchange_payload(offers).await?;
        let answers: Descriptions = steps.sync_exchange_payload(vec![]).await?;
        let answered = offered.into_iter().zip(answers);
        let _ = join_all(answered.map(|(link, answer)| finish(link, answer))).await;
        Ok(())
    }

    async fn answer_all(&self, links: &[RestartLink], plan: &P2pPlan) -> Result<(), anyhow::Error> {
        let steps = self.app.on(WEBRTC_RESTART_STEP);
        let mut offers: Descriptions = steps.sync_exchange_payload(vec![]).await?;
        offers.truncate(MOST_PATHS);
        let answers = join_all(offers.into_iter().map(|offer| accept(links, plan, offer))).await;
        let _: Descriptions = steps.sync_exchange_payload(answers).await?;
        Ok(())
    }
}

/// One description for each path of an exchange, in one order; `None` where there is none.
type Descriptions = Vec<Option<SessionDescription>>;

async fn offer(link: &RestartLink, plan: &P2pPlan) -> Option<SessionDescription> {
    let ice = ice_for(plan, link.relay_only)?;
    link.ask(|reply| RestartStep::Offer { ice, reply }).await
}

/// Whether `description` is by the peer `link` was proven to.
fn is_from(link: &RestartLink, description: &SessionDescription) -> bool {
    certificate(&description.sdp).is_ok_and(|named| named == link.peer_certificate)
}

async fn accept(
    links: &[RestartLink],
    plan: &P2pPlan,
    offer: Option<SessionDescription>,
) -> Option<SessionDescription> {
    let offer = offer?;
    let link = links.iter().find(|link| is_from(link, &offer))?;
    let ice = ice_for(plan, link.relay_only)?;
    link.ask(|reply| RestartStep::Accept { ice, offer, reply })
        .await
}

async fn finish(link: &RestartLink, answer: Option<SessionDescription>) -> Option<()> {
    let answer = answer.filter(|answer| is_from(link, answer))?;
    link.ask(|reply| RestartStep::Finish { answer, reply })
        .await
}

#[cfg(test)]
#[path = "restart_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "overtaken_tests.rs"]
mod overtaken_tests;
