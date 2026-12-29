//! A pair's path work: the background work that moves its link off the server relay, the campaign
//! under `LinkManagerMode::Legacy` and the link manager under `Managed`. It begins when the link's
//! key exchange ends (`launch`), and anew each time the link resumes by proof (`resumed_path`),
//! from the same facts, on the session the link is on then.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_io::tokio::sync::oneshot;
use citadel_types::proto::{SessionSecuritySettings, UdpMode};
use citadel_wire::udp_traversal::turn_relay::TurnRelayConfig;
use netbeam::sync::RelativeNodeType;

#[cfg(not(target_family = "wasm"))]
use super::start::ManagedPair;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::peer::hole_punch_compat_sink_stream::ReliableOrderedCompatStream;
use crate::proto::peer::p2p_campaign::{self, Campaign};
use crate::proto::peer::p2p_path::CampaignEndGuard;
use crate::proto::peer::p2p_plan::P2pPlan;
use crate::proto::peer::peer_crypt::PeerNatInfo;
use crate::proto::peer::peer_layer::PeerConnectionType;
#[cfg(not(target_family = "wasm"))]
use crate::proto::peer::webrtc_path::transports::DirectTransports;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;

/// What a pair's key exchange settled for its path work. Kept with the link, which may outlive
/// the session it was made on.
#[derive(Clone)]
#[cfg_attr(target_family = "wasm", allow(dead_code))]
pub(crate) struct PathFacts<R: Ratchet> {
    pub(crate) peer_connection_type: PeerConnectionType,
    /// The exchange packet's ticket.
    pub(crate) ticket: Ticket,
    pub(crate) peer_nat_info: PeerNatInfo,
    pub(crate) endpoint_ratchet: R,
    pub(crate) node_type: RelativeNodeType,
    pub(crate) udp_mode: UdpMode,
    pub(crate) security: SessionSecuritySettings,
    pub(crate) plan: P2pPlan,
    /// Both NATs are unpredictable: no punch can work.
    pub(crate) direct_impossible: bool,
    pub(crate) turn: Option<TurnRelayConfig>,
    pub(crate) peer_protocol_version: Option<u32>,
}

/// One beginning of a pair's path work, on `session`.
pub(crate) struct Beginning<R: Ratchet, T: PlatformOps> {
    pub(crate) session: CitadelSession<R, T>,
    pub(crate) connection_id: Option<Ticket>,
    /// The channel to release to the kernel; `None` for a link that resumed, whose application
    /// holds it already.
    pub(crate) channel_signal: Option<NodeResult<R>>,
    pub(crate) hole_punch_compat_stream: ReliableOrderedCompatStream<R>,
    pub(crate) sync_instant: Instant,
    pub(crate) cancel_rx: oneshot::Receiver<()>,
    pub(crate) guard: CampaignEndGuard,
}

pub(crate) fn begin<R: Ratchet, T: PlatformOps>(facts: PathFacts<R>, at: Beginning<R, T>) {
    // The P2P manager is native-only; a browser node runs the campaign (and says so in WIRE-A).
    #[cfg(not(target_family = "wasm"))]
    let managed = managed_pair(&facts, &at);
    let transports = at.session.session_manager.direct_transports();
    p2p_campaign::spawn(Campaign {
        session: at.session,
        peer_cid: facts.peer_connection_type.get_original_target_cid(),
        peer_connection_type: facts.peer_connection_type,
        ticket: facts.ticket,
        peer_nat_info: facts.peer_nat_info,
        connection_id: at.connection_id,
        channel_signal: at.channel_signal,
        hole_punch_compat_stream: at.hole_punch_compat_stream,
        endpoint_ratchet: facts.endpoint_ratchet,
        sync_instant: at.sync_instant,
        node_type: facts.node_type,
        udp_mode: facts.udp_mode,
        session_security_settings: facts.security,
        cancel_rx: at.cancel_rx,
        plan: facts.plan,
        direct_impossible: facts.direct_impossible,
        guard: at.guard,
        transports,
        peer_protocol_version: facts.peer_protocol_version,
        #[cfg(not(target_family = "wasm"))]
        managed,
    });
}

/// The pair's manager, on a `Managed` node, for the campaign to hand over to if the peer is
/// `Managed` too. `None` on a `Legacy` node, and for a channel without a connection id.
#[cfg(not(target_family = "wasm"))]
fn managed_pair<R: Ratchet, T: PlatformOps>(
    facts: &PathFacts<R>,
    at: &Beginning<R, T>,
) -> Option<ManagedPair<R, T>> {
    let node = &at.session.session_manager;
    let links = node.link_mode().managed()?.clone();
    // The manager keeps QUIC paths; a pair on WebRTC runs the campaign.
    if !node.direct_transports().has(DirectTransports::QUIC) {
        return None;
    }
    super::moves::read_by_both(at.guard.cell(), facts.peer_protocol_version);
    Some(ManagedPair {
        links,
        session: at.session.as_weak(),
        session_cid: at.session.session_cid.clone(),
        rebinder: node.local_rebinder(),
        peer_connection_type: facts.peer_connection_type,
        ticket: facts.ticket,
        connection: citadel_link::ConnectionId(at.connection_id?.0),
        security: facts.security,
        udp_mode: facts.udp_mode,
        peer_nat_info: facts.peer_nat_info.clone(),
        local_nat: crate::proto::address_wish::client::nat_given(&at.session).class(),
        endpoint_ratchet: facts.endpoint_ratchet.clone(),
        turn: facts.turn.clone(),
        plan: facts.plan.clone(),
        direct_impossible: facts.direct_impossible,
        sync_time: at.sync_instant,
        cell: at.guard.cell().clone(),
        relay_keepalive_until_call_end: node.path_switch_config().relay_keepalive_until_call_end,
    })
}
