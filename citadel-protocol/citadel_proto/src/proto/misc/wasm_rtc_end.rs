//! A browser's end of a WebRTC path: the peer connection its [`RtcHost`] holds.
//!
//! The path code speaks only to the host, never to `RTCPeerConnection` itself, so it runs the same
//! whether the connection lives in this realm or on a page a Worker reaches.

use std::io;
use std::net::SocketAddr;
use std::time::Duration;

use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use citadel_wire::udp_traversal::turn_relay::{RelayChoice, TurnServerCredential};
use citadel_wire::udp_traversal::webrtc_types::{RtcChannelKind, RtcRoute};

use super::udp_internal_interface::{UdpSplittableTypes, WebRtcDataChannelConnector};
use super::wasm_io::IceServerConfig;
use super::wasm_rtc_host::{RtcHost, RtcPeer, RtcPeerSpec, SessionDescription};
use super::wasm_stream::WasmDataChannelStream;
use crate::proto::peer::p2p_ice_plan::IcePlan;
use crate::proto::peer::webrtc_path::end::{EndSpec, WebRtcEnd};
use crate::proto::peer::webrtc_path::reported_relay::choice_of;

pub(super) struct HostedEnd {
    peer: Box<dyn RtcPeer>,
    /// The attempt's relays, by which the host's report of the one in use is named.
    relays: Vec<TurnServerCredential>,
}

impl HostedEnd {
    pub(super) fn open(
        host: &dyn RtcHost,
        spec: EndSpec,
        ice_servers: Vec<IceServerConfig>,
        relays: Vec<TurnServerCredential>,
        relay_only: bool,
        gather_deadline: Duration,
    ) -> io::Result<Self> {
        let spec = RtcPeerSpec {
            ice_servers,
            role: spec.role,
            unreliable: spec.unreliable,
            gather_deadline,
        };
        let peer = match relay_only {
            true => host.create_relay_only_peer(spec),
            false => host.create_peer(spec),
        };
        Ok(Self {
            peer: peer?,
            relays,
        })
    }
}

impl WebRtcEnd for HostedEnd {
    /// A browser goes over to the new pair in this time or not for seconds.
    const SETTLES: Duration = Duration::from_millis(300);
    type Stream = WasmDataChannelStream;

    async fn create_offer(&mut self) -> io::Result<SessionDescription> {
        self.peer.create_offer().await
    }

    async fn accept_offer(&mut self, offer: SessionDescription) -> io::Result<SessionDescription> {
        self.peer.accept_offer(offer).await
    }

    async fn apply_answer(&mut self, answer: SessionDescription) -> io::Result<()> {
        self.peer.apply_answer(answer).await
    }

    async fn open_stream(&mut self) -> io::Result<Self::Stream> {
        let channel = self.peer.open_channel(RtcChannelKind::Reliable).await?;
        Ok(WasmDataChannelStream::new(channel))
    }

    async fn open_datagrams(&mut self) -> io::Result<UdpSplittableTypes> {
        let channel = self.peer.open_channel(RtcChannelKind::Unreliable).await?;
        // ICE owns the addresses and may change them.
        let none = SocketAddr::from(([0, 0, 0, 0], 0));
        let peer = TargettedSocketAddr::new_invariant(none);
        Ok(UdpSplittableTypes::WebRtc(WebRtcDataChannelConnector::new(
            channel, none, peer,
        )))
    }

    async fn route(&mut self) -> io::Result<RtcRoute> {
        self.peer.route().await
    }

    /// A browser gathers anew whenever ICE starts again, from the relays it was opened with.
    fn start_again(&mut self, _: IcePlan, _silent: bool) {}

    /// A page is not told; silence on the path tells it.
    async fn uprooted(&mut self) {
        std::future::pending().await
    }

    async fn relay(&mut self) -> RelayChoice {
        match self.peer.relay().await {
            Ok(reported) => choice_of(&reported, &self.relays),
            Err(err) => {
                log::debug!(target: "citadel", "[WebRTC P2P] the relay in use is unknown: {err}");
                RelayChoice::default()
            }
        }
    }
}
