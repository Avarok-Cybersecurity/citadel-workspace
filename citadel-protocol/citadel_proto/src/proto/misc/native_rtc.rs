//! A native node's end of a WebRTC path, which it opens to meet a browser.

use std::io;
use std::sync::Arc;
use std::time::SystemTime;

use citadel_crypt::ratchets::Ratchet;
use citadel_wire::exports::tokio_rustls::rustls;
use citadel_wire::udp_traversal::turn_relay::RelayChoice;
use citadel_wire::udp_traversal::webrtc::{RtcLink, RtcPeer, RtcPeerSpec, RtcReach};
use citadel_wire::udp_traversal::webrtc_types::{RtcChannelKind, RtcRoute};

use self::network::Network;
use super::native_rtc_stream::RtcByteStream;
use super::platform_ops::PlatformOps;
use super::udp_internal_interface::{RtcDatagrams, UdpSplittableTypes};
use crate::proto::peer::own_relays;
use crate::proto::peer::p2p_ice_plan::IcePlan;
use crate::proto::peer::p2p_outcome::AttemptReport;
use crate::proto::peer::p2p_plan::P2pPlan;
use crate::proto::peer::peer_crypt::IceCandidateData;
use crate::proto::peer::webrtc_path::attempt::WebRtcAttempt;
use crate::proto::peer::webrtc_path::end::{EndSpec, SessionDescription, WebRtcEnd};

/// Before its peer is met, and after.
enum State {
    Gathered(Box<RtcPeer>),
    Linked(RtcLink),
}

pub(super) struct NativeEnd {
    state: Option<State>,
    network: Network,
    /// What the next description is to be gathered with, when it starts ICE again.
    again: Option<(IcePlan, bool)>,
}

/// Runs `attempt` on this node's own WebRTC connection.
pub(super) async fn run<R: Ratchet, T: PlatformOps>(
    attempt: WebRtcAttempt<R, T>,
    plan: &P2pPlan,
    tls: Arc<rustls::ClientConfig>,
) -> AttemptReport {
    let stun_servers =
        own_relays::stun_servers(&attempt.session.stun_servers, own_relays::of_plan(plan));
    let rebinder = attempt.session.session_manager.local_rebinder();
    let network = Network::new(stun_servers, tls, rebinder);
    attempt
        .run(plan, SystemTime::now(), |spec: EndSpec, ice| async move {
            let spec = RtcPeerSpec {
                unreliable: spec.unreliable,
                reach: network.reach(ice).await,
            };
            let peer = RtcPeer::open(spec).await?;
            Ok(NativeEnd {
                state: Some(State::Gathered(Box::new(peer))),
                network,
                again: None,
            })
        })
        .await
}

fn out_of_order() -> io::Error {
    io::Error::other("the WebRTC connection is not at this step")
}

/// What a browser sent beside its description, as the lines they are.
fn lines(candidates: Vec<IceCandidateData>) -> Vec<String> {
    candidates.into_iter().map(|c| c.candidate).collect()
}

/// This end's candidates are in the description itself, where every browser reads them.
fn description(sdp: String) -> SessionDescription {
    SessionDescription {
        sdp,
        ice_candidates: vec![],
    }
}

impl NativeEnd {
    fn gathered(&mut self) -> io::Result<RtcPeer> {
        match self.state.take() {
            Some(State::Gathered(peer)) => Ok(*peer),
            _ => Err(out_of_order()),
        }
    }

    /// Where this end is now, for a description that starts ICE again.
    async fn moved_to(&mut self) -> io::Result<Option<RtcReach>> {
        let (ice, silent) = self.again.take().ok_or_else(out_of_order)?;
        Ok(self.network.moved_to(ice, silent).await)
    }

    fn link(&mut self) -> io::Result<&mut RtcLink> {
        match &mut self.state {
            Some(State::Linked(link)) => Ok(link),
            _ => Err(out_of_order()),
        }
    }
}

impl WebRtcEnd for NativeEnd {
    type Stream = RtcByteStream;

    async fn create_offer(&mut self) -> io::Result<SessionDescription> {
        if let Some(State::Gathered(peer)) = &mut self.state {
            return peer.create_offer().map(description);
        }
        let moved_to = self.moved_to().await?;
        self.link()?.restart_offer(moved_to).await.map(description)
    }

    async fn accept_offer(&mut self, offer: SessionDescription) -> io::Result<SessionDescription> {
        let candidates = lines(offer.ice_candidates);
        if let Some(State::Linked(_)) = &self.state {
            let moved_to = self.moved_to().await?;
            let link = self.link()?;
            let answer = link
                .accept_restart(&offer.sdp, &candidates, moved_to)
                .await?;
            return Ok(description(answer));
        }
        let (answer, link) = self.gathered()?.accept_offer(&offer.sdp, &candidates)?;
        self.state = Some(State::Linked(link));
        Ok(description(answer))
    }

    async fn apply_answer(&mut self, answer: SessionDescription) -> io::Result<()> {
        let candidates = lines(answer.ice_candidates);
        if let Some(State::Linked(link)) = &self.state {
            return link.finish_restart(&answer.sdp, &candidates).await;
        }
        let link = self.gathered()?.apply_answer(&answer.sdp, &candidates)?;
        self.state = Some(State::Linked(link));
        Ok(())
    }

    async fn open_stream(&mut self) -> io::Result<Self::Stream> {
        let channel = self.link()?.open_channel(RtcChannelKind::Reliable).await?;
        Ok(RtcByteStream::new(channel))
    }

    async fn open_datagrams(&mut self) -> io::Result<UdpSplittableTypes> {
        let channel = self
            .link()?
            .open_channel(RtcChannelKind::Unreliable)
            .await?;
        Ok(UdpSplittableTypes::WebRtc(RtcDatagrams::new(channel)))
    }

    async fn route(&mut self) -> io::Result<RtcRoute> {
        let link = self.link()?;
        let (route, first_hop) = (link.route(), link.first_hop());
        self.network.follows(first_hop);
        route.ok_or_else(|| io::Error::other("no channel has opened"))
    }

    async fn relay(&mut self) -> RelayChoice {
        self.link()
            .map_or_else(|_| RelayChoice::default(), |link| link.relay())
    }

    fn start_again(&mut self, ice: IcePlan, silent: bool) {
        self.again = Some((ice, silent));
    }

    async fn uprooted(&mut self) {
        self.network.uprooted().await
    }
}

#[path = "native_rtc_network.rs"]
mod network;
