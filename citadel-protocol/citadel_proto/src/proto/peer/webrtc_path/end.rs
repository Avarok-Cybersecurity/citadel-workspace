//! One end of a WebRTC peer connection, as the path code drives it.

use std::future::Future;
use std::io;
use std::time::Duration;

use crate::proto::misc::citadel_stream::CitadelStream;
use citadel_wire::udp_traversal::turn_relay::RelayChoice;
use citadel_wire::udp_traversal::webrtc_types::{Fingerprints, RtcRole, RtcRoute};
use serde::{Deserialize, Serialize};

use crate::macros::{ContextRequirements, LocalContextRequirements};
use crate::proto::misc::udp_internal_interface::UdpSplittableTypes;
use crate::proto::peer::p2p_ice_plan::IcePlan;
use crate::proto::peer::peer_crypt::IceCandidateData;

/// The most one message of the reliable channel carries. SCTP sends a message whole before the
/// next one on any channel, so a large one holds up the datagrams beside it: 16 KiB is 130 ms at
/// 1 Mbit/s.
pub(crate) const RELIABLE_MESSAGE_LEN: usize = 16 * 1024;
/// The most one datagram carries.
pub(crate) const DATAGRAM_LEN: usize = u16::MAX as usize;

/// One side of the SDP exchange: the description and every ICE candidate gathered for it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SessionDescription {
    pub sdp: String,
    pub ice_candidates: Vec<IceCandidateData>,
}

/// What an end is opened with.
#[derive(Clone, Copy, Debug)]
pub(crate) struct EndSpec {
    pub(crate) role: RtcRole,
    /// Whether the channel for datagrams is opened beside the reliable one.
    pub(crate) unreliable: bool,
}

/// One end: a browser's `RTCPeerConnection`, or a native node's `webrtc::RtcPeer`.
pub(crate) trait WebRtcEnd: Sized + ContextRequirements {
    type Stream: CitadelStream;

    /// How long after ICE started again this end takes to go over to what it found and to send
    /// again what waited, where it does so at all.
    const SETTLES: Duration;

    /// Initiator: the offer.
    fn create_offer(
        &mut self,
    ) -> impl Future<Output = io::Result<SessionDescription>> + LocalContextRequirements<'_>;
    /// Responder: the answer to `offer`.
    fn accept_offer(
        &mut self,
        offer: SessionDescription,
    ) -> impl Future<Output = io::Result<SessionDescription>> + LocalContextRequirements<'_>;
    /// Initiator: the responder's answer.
    fn apply_answer(
        &mut self,
        answer: SessionDescription,
    ) -> impl Future<Output = io::Result<()>> + LocalContextRequirements<'_>;
    /// The reliable channel, once open.
    fn open_stream(
        &mut self,
    ) -> impl Future<Output = io::Result<Self::Stream>> + LocalContextRequirements<'_>;
    /// The channel for datagrams, once open.
    fn open_datagrams(
        &mut self,
    ) -> impl Future<Output = io::Result<UdpSplittableTypes>> + LocalContextRequirements<'_>;
    /// The route in use. Asked once a channel is open.
    fn route(
        &mut self,
    ) -> impl Future<Output = io::Result<RtcRoute>> + LocalContextRequirements<'_>;
    /// The relay this end sends through, as far as it can tell; empty when the route starts at
    /// this end's own address. Asked of a relayed route.
    fn relay(&mut self) -> impl Future<Output = RelayChoice> + LocalContextRequirements<'_>;
    /// The next offer, or the answer to the next one, starts ICE again on the connection as it
    /// stands, with what `ice` allows. `silent` says that nothing comes back over the path, so
    /// this end's addresses are not to be relied on even if the network looks the same.
    fn start_again(&mut self, ice: IcePlan, silent: bool);
    /// Resolves each time this device's network changes so that the route's packets would no
    /// longer leave as they did. Never on an end that cannot tell.
    fn uprooted(&mut self) -> impl Future<Output = ()> + LocalContextRequirements<'_>;
}

/// A connected end: its channels, the route under them, and the certificates their DTLS is
/// bound to.
pub(crate) struct OpenedPath<E: WebRtcEnd> {
    /// Kept to be asked again: ICE may move the route.
    pub(crate) end: E,
    /// Only a relay may carry the route.
    pub(crate) relay_only: bool,
    pub(crate) stream: E::Stream,
    pub(crate) datagrams: Option<UdpSplittableTypes>,
    pub(crate) route: crate::proto::peer::p2p_path::P2pRoute,
    /// The relay this end sends through, for a relayed route.
    pub(crate) relay: RelayChoice,
    pub(crate) certificates: Fingerprints,
}
