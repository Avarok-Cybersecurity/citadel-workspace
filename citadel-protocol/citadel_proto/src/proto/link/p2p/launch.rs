//! `launch_link` (S-P1): what both key-exchange arms did once their channel existed, written
//! once. It picks the request's ticket, builds the kernel's `PeerChannelCreated`, stamps the
//! plan and the class gates, and begins the pair's path work (`path_work`).

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_io::tokio::sync::oneshot;
use citadel_types::proto::{SessionSecuritySettings, UdpMode};
use netbeam::sync::RelativeNodeType;

use super::path_work::{begin, Beginning, PathFacts};
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::{NodeResult, PeerChannelCreated};
use crate::proto::peer::channel::{PeerChannel, UdpChannel};
use crate::proto::peer::class_gates::ClassGates;
use crate::proto::peer::connect_intent;
use crate::proto::peer::hole_punch_compat_sink_stream::ReliableOrderedCompatStream;
use crate::proto::peer::kex_order;
use crate::proto::peer::kex_path::{self, KexPath};
use crate::proto::peer::p2p_path::CampaignEndGuard;
use crate::proto::peer::p2p_plan::execution_plan;
use crate::proto::peer::peer_crypt::PeerNatInfo;
use crate::proto::peer::peer_layer::PeerConnectionType;
#[cfg(not(target_family = "wasm"))]
use crate::proto::peer::volunteer::pair::takes_part;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::OutgoingPeerConnectionAttempt;

/// Everything a key-exchange arm hands over once the pair's channel exists.
pub(crate) struct LaunchedPair<R: Ratchet, T: PlatformOps> {
    pub(crate) session: CitadelSession<R, T>,
    /// This side's view of the connection (the arm's `conn.reverse()`).
    pub(crate) peer_connection_type: PeerConnectionType,
    /// The exchange packet's ticket.
    pub(crate) ticket: Ticket,
    pub(crate) peer_nat_info: PeerNatInfo,
    pub(crate) channel: PeerChannel<R>,
    pub(crate) udp_rx_opt: Option<oneshot::Receiver<UdpChannel<R>>>,
    pub(crate) hole_punch_compat_stream: ReliableOrderedCompatStream<R>,
    pub(crate) endpoint_ratchet: R,
    pub(crate) peer_cid: u64,
    pub(crate) sync_instant: Instant,
    pub(crate) node_type: RelativeNodeType,
    /// The settings the exchange's state was built with.
    pub(crate) kem_settings: SessionSecuritySettings,
    /// This side's own dial, when it dialled (its kernel ticket and offered settings).
    pub(crate) outgoing: Option<OutgoingPeerConnectionAttempt>,
    /// Both NATs are unpredictable: no punch can work.
    pub(crate) needs_turn: bool,
    pub(crate) cancel_rx: oneshot::Receiver<()>,
    pub(crate) kex_path: Option<KexPath>,
    pub(crate) turn: Option<citadel_wire::udp_traversal::turn_relay::TurnRelayConfig>,
}

/// Starts the pair's link: the kernel gets its channel (released as the campaign always did),
/// and the path work begins in the background.
pub(crate) fn launch_link<R: Ratchet, T: PlatformOps>(pair: LaunchedPair<R, T>) {
    let LaunchedPair {
        session,
        peer_connection_type,
        ticket,
        peer_nat_info,
        channel,
        udp_rx_opt,
        hole_punch_compat_stream,
        endpoint_ratchet,
        peer_cid,
        sync_instant,
        node_type,
        kem_settings,
        outgoing,
        needs_turn,
        cancel_rx,
        kex_path,
        turn,
    } = pair;
    let udp_mode = if udp_rx_opt.is_some() {
        UdpMode::Enabled
    } else {
        UdpMode::Disabled
    };
    // The dialler answers its own request's ticket; a side that did not dial answers the
    // exchange's.
    let (init_ticket, session_security_settings) = match outgoing {
        Some(OutgoingPeerConnectionAttempt {
            ticket: stored_ticket,
            session_security_settings: stored_settings,
            ..
        }) => (stored_ticket, stored_settings),
        None => {
            log::trace!(target: "citadel", "Using the exchange's ticket for peer {peer_cid} (no dial of our own)");
            (ticket, kem_settings)
        }
    };
    let peer_protocol_version = channel.peer_protocol_version();
    let connection_id = channel.connection_id();
    let guard = CampaignEndGuard::start(channel.p2p_path_cell());
    let channel_signal = NodeResult::PeerChannelCreated(PeerChannelCreated {
        ticket: init_ticket,
        channel: channel.into(),
        udp_rx_opt,
    });
    // The order both ends asked for in their signed stages, when both signed (`kex_order`).
    let ranking = session.session_manager.path_ranking();
    let terms = guard.cell().move_slot().kex_terms();
    let orders = kex_order::agreed(&ranking, terms.own_signed, terms.peer);
    guard.cell().move_slot().set_orders(orders);
    let for_call =
        connect_intent::take_for_call(&mut inner_mut_state!(session.state_container), peer_cid);
    if for_call {
        guard.cell().move_slot().ask_media_attempt();
    }
    let stamped = kex_path::stamped_plan(kex_path.as_ref());
    guard
        .cell()
        .set_gates(ClassGates::from_stamped(stamped.as_ref()));
    #[cfg(not(target_family = "wasm"))]
    let plan = execution_plan(stamped.as_ref(), needs_turn, turn.clone())
        .with_peer_relay(stamped.as_ref(), takes_part(peer_protocol_version));
    #[cfg(target_family = "wasm")]
    let plan = execution_plan(stamped.as_ref(), needs_turn, turn.clone());
    crate::proto::peer::p2p_select_driver::spawn(
        guard.cell().clone(),
        ranking,
        session.session_manager.path_switch_config(),
        crate::proto::peer::p2p_select_driver::SelectFacts::of(&plan),
        inner_state!(session.state_container).c2s_rtt(),
    );
    let facts = PathFacts {
        peer_connection_type,
        ticket,
        peer_nat_info,
        endpoint_ratchet,
        node_type,
        udp_mode,
        security: session_security_settings,
        plan,
        direct_impossible: needs_turn,
        turn,
        peer_protocol_version,
    };
    inner_mut_state!(session.state_container).keep_path_facts(peer_cid, &facts);
    // The channel is usable over the relay now; the campaign releases it (the receiver at once,
    // the initiator once the receiver's vconn provably exists) and upgrades it in the background.
    begin(
        facts,
        Beginning {
            session,
            connection_id,
            channel_signal: Some(channel_signal),
            hole_punch_compat_stream,
            sync_instant,
            cancel_rx,
            guard,
        },
    );
}
