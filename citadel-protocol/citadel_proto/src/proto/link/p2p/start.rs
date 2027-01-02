//! A pair that may run under its link manager: everything `run_managed` needs except the
//! coordination endpoint, gathered when the key exchange finished. The campaign holds it until
//! the endpoint registered and both ends agreed (`agree`), then hands over or drops it.

use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_link::{
    ConnectionId, LinkConfig, LinkCore, LinkKind, LinkSettings, NatClass, PeerCaps,
};
use citadel_types::proto::{SessionSecuritySettings, UdpMode};
use citadel_wire::direct_verdict::DirectVerdict;
use citadel_wire::udp_traversal::turn_relay::TurnRelayConfig;
use netbeam::sync::network_endpoint::NetworkEndpoint;

use super::context::{P2pLinkContext, WeakSession};
use super::establisher::P2pEstablisher;
use super::handles::P2pChannel;
use super::managed::{run_managed, OutcomeSink, P2pPorts};
use super::moves::MoveSettings;
use crate::constants::{protocol_version_at_least, TURN_RENEWAL_SINCE};
use crate::proto::link::reattach::v3::p2p::offer::exchange;
use crate::proto::link::ManagedLinks;
use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::local_rebind::LocalRebinder;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::p2p_plan::P2pPlan;
use crate::proto::peer::peer_crypt::PeerNatInfo;
use crate::proto::peer::peer_layer::PeerConnectionType;
use crate::proto::peer::volunteer::link::VolunteerLink;
use crate::proto::peer::volunteer::pair as volunteer;
use crate::proto::peer::webrtc_path::proof::PeerProof;
use crate::proto::peer::webrtc_path::transports::quic_proof;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;

/// One pair's facts, for the manager.
pub(crate) struct ManagedPair<R: Ratchet, T: PlatformOps> {
    /// The node's: its policy, and the clock every deadline of the pair's manager reads.
    pub(crate) links: ManagedLinks,
    pub(crate) session: WeakSession<R, T>,
    pub(crate) session_cid: DualRwLock<Option<u64>>,
    pub(crate) rebinder: LocalRebinder,
    pub(crate) peer_connection_type: PeerConnectionType,
    pub(crate) ticket: Ticket,
    pub(crate) connection: ConnectionId,
    pub(crate) security: SessionSecuritySettings,
    pub(crate) udp_mode: UdpMode,
    pub(crate) peer_nat_info: PeerNatInfo,
    pub(crate) local_nat: NatClass,
    pub(crate) endpoint_ratchet: R,
    pub(crate) turn: Option<TurnRelayConfig>,
    pub(crate) plan: P2pPlan,
    pub(crate) direct_impossible: bool,
    pub(crate) sync_time: Instant,
    pub(crate) cell: P2pPathCell,
    /// `PathSwitchConfig::relay_keepalive_until_call_end`, for the pair's moves.
    pub(crate) relay_keepalive_until_call_end: bool,
}

impl<R: Ratchet, T: PlatformOps> ManagedPair<R, T> {
    /// Runs the pair's manager on the registered endpoint until the connection ends. `quic_proof`
    /// is what the peer can prove of its QUIC connections' certificates.
    pub(crate) async fn run(
        self,
        app: NetworkEndpoint,
        quic_proof: PeerProof,
        peer_protocol_version: Option<u32>,
    ) {
        let local_cid = self.peer_connection_type.get_original_session_cid();
        let peer_cid = self.peer_connection_type.get_original_target_cid();
        let peer_nat = self.peer_nat_info.peer_nat.class();
        let settings = LinkSettings {
            security: self.security,
            udp_mode: self.udp_mode,
        };
        let config = LinkConfig {
            kind: LinkKind::Peer {
                local_cid,
                peer_cid,
            },
            connection: self.connection,
            policy: *self.links.policy(),
            // Both ends carry the negotiation lane; a P2P route
            // is resealed under the live keys; a P2P seal is never reattached (C2S only); a pair
            // that agreed a stage order meets before each heal (`link::p2p::order`).
            caps: PeerCaps {
                in_band: true,
                reseal: true,
                reattach: false,
                ordered_by_traffic: self.cell.stage_orders().is_some(),
            },
            settings,
            plan: None,
            local_nat: self.local_nat,
        };
        let core = match LinkCore::new(config) {
            Ok(core) => core,
            Err(err) => {
                log::error!(target: "citadel", "P2P link to {peer_cid} refused its config ({err:?}); it stays on the server relay");
                return;
            }
        };
        let Some((kernel_tx, volunteer_hubs, verdict)) =
            CitadelSession::upgrade_weak(&self.session).map(|session| {
                let hubs = session.session_manager.volunteer_hubs();
                let verdict = DirectVerdict::of(
                    &crate::proto::address_wish::client::nat_given(&session),
                    &self.peer_nat_info.peer_nat,
                );
                (
                    session.kernel_tx.clone(),
                    hubs.subscribe(local_cid),
                    verdict,
                )
            })
        else {
            log::trace!(target: "citadel", "P2P link to {peer_cid}: the session ended before its manager started");
            return;
        };
        let sink = OutcomeSink {
            cell: self.cell.clone(),
            kernel_tx,
            session_cid: self.session_cid.get(),
            connection_id: Ticket(self.connection.0),
            peer_nat,
        };
        let direct = self
            .plan
            .tries(crate::proto::peer::p2p_outcome::PathStage::Direct);
        let ipv6 = self.cell.move_slot().ipv6();
        ipv6.set_plan(direct, direct && verdict.ipv4, direct && verdict.ipv6);
        let plan = super::order::link_plan(&self.plan, self.direct_impossible);
        let ports = P2pPorts::new(app.clone(), plan, peer_cid, self.rebinder, sink);
        let (offer_app, latest) = (app.clone(), self.endpoint_ratchet.version());
        let volunteer_app = app.clone();
        let volunteer_cell = self.cell.clone();
        let (volunteer_link, link_ends) = match volunteer::takes_part(peer_protocol_version) {
            true => {
                let (link, ends) = VolunteerLink::new();
                *self.cell.volunteer_slot().link.lock() = Some(link.clone());
                (Some(link), Some(ends))
            }
            false => (None, None),
        };
        let peer_is_current = protocol_version_at_least(peer_protocol_version, TURN_RENEWAL_SINCE);
        let ctx = P2pLinkContext {
            session: self.session,
            session_cid: self.session_cid,
            local_cid,
            peer_cid,
            peer_connection_type: self.peer_connection_type,
            ticket: self.ticket,
            connection: self.connection,
            security: self.security,
            peer_nat_info: self.peer_nat_info,
            local_nat: self.local_nat,
            peer_nat,
            app,
            endpoint_ratchet: self.endpoint_ratchet,
            quic_proof,
            both_stop_without_udp: peer_is_current,
            turn: self.turn,
            sync_time: self.sync_time,
            cell: self.cell.clone(),
            volunteer: volunteer_link,
            peer_protocol_version,
            volunteer_route: super::volunteer_route::HeldVolunteerRoute::empty(),
        };
        let clock = self.links.clock().clone();
        let establisher = P2pEstablisher {
            ctx: Arc::new(ctx),
            clock: clock.clone(),
            no_udp_here: Arc::default(),
        };
        let route_ctx = establisher.ctx.clone();
        let channel = P2pChannel::held_by_the_kernel();
        // Moves run only on a pair that agreed a stage order: both ends then take part.
        let moves = self.cell.stage_orders().map(|_| MoveSettings {
            udp_mode: self.udp_mode,
            keep_relay_for_calls: self.relay_keepalive_until_call_end,
            renews_turn: peer_is_current,
        });
        // A link that resumed holds the chains its first offers made; it makes no new ones.
        let resume = match self.cell.resumes_by_proof() {
            true => None,
            false => self.cell.move_slot().kex_terms().resume,
        };
        let offers = async {
            if let Some(seed) = resume {
                exchange(&offer_app, &self.cell, seed, &self.links, latest).await;
            }
        };
        let managed = run_managed(
            core,
            establisher,
            ports,
            clock,
            channel,
            self.cell.clone(),
            moves,
        );
        let volunteer = async {
            if let Some(ends) = link_ends {
                let (app, hubs, cell) = (&volunteer_app, volunteer_hubs, volunteer_cell);
                let keep = super::volunteer_route_keep::run(route_ctx, hubs.clone());
                let serve =
                    volunteer::serve(app, hubs, peer_cid, peer_protocol_version, cell, ends);
                futures::join!(serve, keep);
            }
        };
        // The pair's volunteer part lives no longer than its manager.
        let managed = async move {
            futures::pin_mut!(managed, volunteer);
            if let futures::future::Either::Right(((), managed)) =
                futures::future::select(managed, volunteer).await
            {
                managed.await;
            }
        };
        let ((), ()) = futures::join!(offers, managed);
    }
}

/// Runs the pair under its manager when both ends are Managed (`agree`); `false` leaves the
/// pair to the campaign. Every node takes part in the exchange, Legacy too.
pub(crate) async fn hand_over<R: Ratchet, T: PlatformOps>(
    managed: Option<ManagedPair<R, T>>,
    app: &NetworkEndpoint,
    peer_protocol_version: Option<u32>,
) -> bool {
    let agreed = super::agree::agree_mode(app, managed.is_some(), peer_protocol_version).await;
    match (agreed, managed) {
        (true, Some(pair)) => {
            pair.run(
                app.clone(),
                quic_proof(peer_protocol_version),
                peer_protocol_version,
            )
            .await;
            true
        }
        _ => false,
    }
}
