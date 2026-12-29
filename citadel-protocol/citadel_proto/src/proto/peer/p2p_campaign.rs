//! The background campaign that moves a peer connection off the server relay.
//!
//! A peer connection is usable the moment both peers hold the keys: its traffic rides the
//! Citadel server relay, end-to-end encrypted, from the first message. The application gets its
//! `PeerChannel` then, and never waits for NAT traversal. This campaign runs beside it: it hole
//! punches (and tries TURN when configured), and when a P2P route attaches, the channel upgrades
//! in place — routing is decided per packet, and both routes feed one ordered channel.
//!
//! **Releasing the channel.** A message the initiator sends right after its channel exists can
//! overtake the receiver's key-exchange stage on the way through the server; the receiver, with
//! no virtual connection yet, would drop it, and the ordered channel would wait for it forever.
//! So the receiver (whose peer already has its virtual connection) releases at once, and the
//! initiator releases on proof that the receiver's exists: the receiver's registration greeting on
//! the relayed coordination endpoint, which it sends only after creating it.
//!
//! **Losing the route.** When a P2P route ends while the connection is live, traffic falls back to
//! the relay (see `fall_back_to_server_relay`) and the campaign retries, bounded: at most
//! [`RECOVERY_ATTEMPTS`] attempts, waiting [`RECOVERY_BACKOFF`] before the first and doubling up
//! to [`RECOVERY_BACKOFF_MAX`]. That wait is the hysteresis: a path that keeps failing is retried
//! ever less often and then left on the relay. A route that stayed up for [`STABLE_ROUTE`] earns a
//! fresh budget. Both peers run the same schedule and meet on the coordination endpoint before
//! each retry; a peer that does not arrive within [`RENDEZVOUS_TIMEOUT`] ends the campaign.
//!
//! **Giving up is not for life**: out of retries (or after a
//! first attempt that failed), the campaign parks on the coordination endpoint until either
//! application calls `PeerChannel::upgrade`, then retries with a fresh budget. The two peers agree
//! on every retry at its rendezvous (see `p2p_rearm`), so they give up, park and re-arm together.
//!
//! The campaign's state is published on the connection's [`P2pPathCell`], which is what
//! `PeerChannel::ensure_direct` follows. Every attempt's outcome (see `p2p_outcome`) is published
//! there too, and sent to the kernel.

use crate::proto::peer::connect_stage::{self, ConnectStage};
use crate::proto::peer::coordination::COORDINATION_WIRE;
use crate::proto::peer::volunteer::beside_campaign::BesideCampaign;
use crate::proto::peer::volunteer::pair::takes_part;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::egress_use::for_use;
use citadel_io::time::Instant;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::RelativeNodeType;

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::peer::p2p_outcome::{
    OutcomeContext, PathAttemptOutcome, PeerPathOutcome, StageFailure,
};
use crate::proto::peer::webrtc_path::transports;

/// How long the initiator waits for the receiver's registration greeting before releasing its
/// channel anyway (the receiver never registered: it lost a dual-connect race). The channel then
/// works as it always did; only the campaign is skipped.
pub(crate) const REGISTER_TIMEOUT: Duration = Duration::from_secs(15);
/// Retries after a P2P route is lost, before the connection stays on the relay.
pub(crate) const RECOVERY_ATTEMPTS: u32 = 3;
/// Wait before the first retry; doubles per retry.
pub(crate) const RECOVERY_BACKOFF: Duration = Duration::from_secs(2);
pub(crate) const RECOVERY_BACKOFF_MAX: Duration = Duration::from_secs(60);
/// A route that stayed up this long resets the retry budget and backoff.
pub(crate) const STABLE_ROUTE: Duration = Duration::from_secs(300);
/// How long a retry waits for the peer to meet it on the coordination endpoint.
pub(crate) const RENDEZVOUS_TIMEOUT: Duration = citadel_types::proto::timing::P2P_STAGE_TIMEOUT;

pub(crate) use super::p2p_campaign_facts::Campaign;

/// Starts the campaign on its own task: the inbound packet processor that forged the connection
/// must not wait on NAT traversal. Whatever it opens, now or for a later route, is for this pair.
pub(crate) fn spawn<R: Ratchet, T: PlatformOps>(campaign: Campaign<R, T>) {
    let pair = campaign.session.use_toward(campaign.peer_cid);
    spawn!(for_use(pair, run(campaign)));
}

async fn run<R: Ratchet, T: PlatformOps>(campaign: Campaign<R, T>) {
    let Campaign {
        session,
        peer_connection_type,
        ticket,
        peer_nat_info,
        connection_id,
        channel_signal,
        hole_punch_compat_stream,
        endpoint_ratchet,
        peer_cid,
        sync_instant,
        node_type,
        udp_mode,
        session_security_settings,
        cancel_rx,
        plan,
        direct_impossible,
        guard,
        transports,
        peer_protocol_version,
        #[cfg(not(target_family = "wasm"))]
        managed,
    } = campaign;
    let started = Instant::now();
    let cell = guard.cell().clone();
    let outcomes = OutcomeContext::new(
        peer_cid,
        &plan,
        direct_impossible,
        crate::proto::address_wish::client::nat_given(&session).class(),
        peer_nat_info.peer_nat.class(),
        !transports::can_choose(peer_protocol_version),
    );
    let session_cid = session.session_cid.get();
    let hubs = session.session_manager.volunteer_hubs();
    let volunteer = BesideCampaign::of(
        &hubs,
        session_cid,
        peer_protocol_version,
        takes_part(peer_protocol_version),
    );
    let weak_session = session.as_weak();
    let kernel_tx = session.kernel_tx.clone();
    drop(session);
    let attempts = AtomicU32::new(0);
    let next_attempt = || attempts.fetch_add(1, Ordering::Relaxed) + 1;
    let publish = |outcome: PathAttemptOutcome| {
        log::info!(target: "citadel", "P2P attempt {} to peer {peer_cid}: {:?} ({:?})", outcome.attempt, outcome.path, outcome.stages);
        cell.record_outcome(outcome.clone());
        let Some(session_cid) = session_cid else {
            return;
        };
        let event = NodeResult::PeerPathOutcome(PeerPathOutcome {
            session_cid,
            connection_id,
            outcome,
        });
        if kernel_tx.unbounded_send(event).is_err() {
            log::debug!(target: connect_stage::PEER_CONNECT_TARGET, "Kernel gone before a path outcome for peer {peer_cid} could be delivered");
        }
    };

    let stage = |reached: ConnectStage| {
        if let Some(this_cid) = session_cid {
            connect_stage::reached(this_cid, peer_cid, reached);
        }
    };
    let body = async {
        let release = |signal: Option<NodeResult<R>>| {
            let Some(signal) = signal else { return };
            stage(ConnectStage::ChannelReleased);
            if kernel_tx.unbounded_send(signal).is_err() {
                log::warn!(target: "citadel", "Kernel gone before the channel to peer {peer_cid} could be delivered");
            }
        };
        let register = citadel_io::time::timeout(
            REGISTER_TIMEOUT,
            NetworkEndpoint::register(node_type, hole_punch_compat_stream, COORDINATION_WIRE),
        );
        let app = match node_type {
            RelativeNodeType::Receiver => {
                release(channel_signal);
                register.await
            }
            RelativeNodeType::Initiator => {
                let registered = register.await;
                release(channel_signal);
                registered
            }
        };
        let app = match app {
            Ok(Ok(app)) => {
                stage(ConnectStage::CoordinationRegistered);
                app
            }
            Ok(Err(err)) => {
                stage(ConnectStage::CoordinationFailed);
                log::warn!(target: "citadel", "Coordination endpoint for peer {peer_cid} failed to register ({err}); staying on the server relay");
                publish(outcomes.unmet(
                    next_attempt(),
                    StageFailure::Signalling,
                    started.elapsed(),
                ));
                return;
            }
            Err(_) => {
                stage(ConnectStage::CoordinationFailed);
                log::warn!(target: "citadel", "Coordination endpoint for peer {peer_cid} did not register within {REGISTER_TIMEOUT:?}; staying on the server relay");
                publish(outcomes.unmet(next_attempt(), StageFailure::Timeout, started.elapsed()));
                return;
            }
        };
        super::p2p_campaign_paths::carry(super::p2p_campaign_paths::Registered {
            app,
            #[cfg(not(target_family = "wasm"))]
            managed,
            peer_protocol_version,
            volunteer,
            cell: cell.clone(),
            peer_cid,
            session_cid,
            transports,
            publish: &publish,
            next_attempt: &next_attempt,
            outcomes,
            started,
            plan,
            weak_session,
            peer_connection_type,
            ticket,
            peer_nat_info,
            endpoint_ratchet,
            sync_instant,
            node_type,
            udp_mode,
            session_security_settings,
        })
        .await;
    };

    citadel_io::tokio::select! {
        _ = body => {}
        _ = cancel_rx => {
            log::debug!(target: connect_stage::PEER_CONNECT_TARGET, "P2P campaign for peer {peer_cid} cancelled");
        }
    }
    drop(guard);
}
