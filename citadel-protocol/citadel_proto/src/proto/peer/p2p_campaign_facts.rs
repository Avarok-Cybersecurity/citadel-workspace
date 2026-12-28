//! What a P2P campaign starts with ([`Campaign`], `p2p_campaign`) and what it carries past the
//! registration of its coordination endpoint ([`Registered`], `p2p_campaign_paths`).

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_io::tokio::sync::oneshot;
use citadel_types::proto::{SessionSecuritySettings, UdpMode};
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::RelativeNodeType;

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::peer::hole_punch_compat_sink_stream::ReliableOrderedCompatStream;
use crate::proto::peer::p2p_outcome::OutcomeContext;
use crate::proto::peer::p2p_path::{CampaignEndGuard, P2pPathCell};
use crate::proto::peer::p2p_plan::P2pPlan;
use crate::proto::peer::peer_crypt::PeerNatInfo;
use crate::proto::peer::peer_layer::PeerConnectionType;
use crate::proto::peer::volunteer::beside_campaign::BesideCampaign;
use crate::proto::peer::webrtc_path::transports::DirectTransports;
use crate::proto::remote::Ticket;
use crate::proto::session::{CitadelSession, WeakSession};

pub(crate) struct Campaign<R: Ratchet, T: PlatformOps> {
    pub(crate) session: CitadelSession<R, T>,
    pub(crate) peer_connection_type: PeerConnectionType,
    pub(crate) ticket: Ticket,
    pub(crate) peer_nat_info: PeerNatInfo,
    pub(crate) connection_id: Option<Ticket>,
    /// The channel to release to the kernel, unless its application holds it already.
    pub(crate) channel_signal: Option<NodeResult<R>>,
    pub(crate) hole_punch_compat_stream: ReliableOrderedCompatStream<R>,
    pub(crate) endpoint_ratchet: R,
    pub(crate) peer_cid: u64,
    pub(crate) sync_instant: Instant,
    pub(crate) node_type: RelativeNodeType,
    pub(crate) udp_mode: UdpMode,
    pub(crate) session_security_settings: SessionSecuritySettings,
    /// Fires (by being dropped) when the connection attempt this campaign belongs to is
    /// superseded or the session shuts down.
    pub(crate) cancel_rx: oneshot::Receiver<()>,
    pub(crate) plan: P2pPlan,
    /// Whether both NATs are unpredictable (no hole punch can work), as the plan was made from.
    pub(crate) direct_impossible: bool,
    pub(crate) guard: CampaignEndGuard,
    /// What this node can open a direct path on, and the version its peer speaks.
    pub(crate) transports: DirectTransports,
    pub(crate) peer_protocol_version: Option<u32>,
    /// The pair's manager, on a `Managed` node (WIRE-A: used only if the peer is Managed too).
    #[cfg(not(target_family = "wasm"))]
    pub(crate) managed: Option<crate::proto::link::p2p::start::ManagedPair<R, T>>,
}

/// What the campaign carries past its registration: its facts, and how it publishes outcomes.
pub(super) struct Registered<'a, R: Ratchet, T: PlatformOps, P, N> {
    pub(super) app: NetworkEndpoint,
    #[cfg(not(target_family = "wasm"))]
    pub(super) managed: Option<crate::proto::link::p2p::start::ManagedPair<R, T>>,
    pub(super) peer_protocol_version: Option<u32>,
    pub(super) volunteer: BesideCampaign,
    pub(super) cell: P2pPathCell,
    pub(super) peer_cid: u64,
    pub(super) session_cid: Option<u64>,
    pub(super) transports: DirectTransports,
    pub(super) publish: &'a P,
    pub(super) next_attempt: &'a N,
    pub(super) outcomes: OutcomeContext,
    pub(super) started: Instant,
    pub(super) plan: P2pPlan,
    pub(super) weak_session: WeakSession<R, T>,
    pub(super) peer_connection_type: PeerConnectionType,
    pub(super) ticket: Ticket,
    pub(super) peer_nat_info: PeerNatInfo,
    pub(super) endpoint_ratchet: R,
    pub(super) sync_instant: Instant,
    pub(super) node_type: RelativeNodeType,
    pub(super) udp_mode: UdpMode,
    pub(super) session_security_settings: SessionSecuritySettings,
}
