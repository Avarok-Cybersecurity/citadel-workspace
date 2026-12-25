//! Keeps a pair's route through a volunteer (`volunteer_route`): for each tunnel end this session
//! is told of towards the peer, agree the route with the peer, open it, confirm it, hold it and
//! measure it until a stage takes it, it closes, or a newer tunnel replaces it.

use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::timeout;
use citadel_io::tokio::sync::watch;
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use citadel_types::proto::volunteer::AvoidedVolunteers;

use super::context::P2pLinkContext;
use super::direct::accept_one;
use super::sampler::reading;
use super::standby::MEASURE_EVERY;
use super::turn::RelayedPath;
use super::volunteer_explore::explore;
use super::volunteer_route::{agree_route, listens, HeldTunnel, RouteHello, TunnelEndpoint};
use super::volunteer_vpn::{has_vpn_channel, VolunteerCarrier};
use crate::proto::misc::native_connect::{p2p_connect_over_tunnel, p2p_listener_over_tunnel};
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::p2p_volunteer_vpn::VolunteerVpn;
use crate::proto::peer::quic_binding::{QuicBinding, TransportBinding};
use crate::proto::peer::volunteer::hub_tunnels::TunnelNotice;
use crate::proto::peer::volunteer::hubs::VolunteerHub;
use crate::proto::peer::volunteer::pair::wait_for_hub;
use crate::proto::peer::volunteer::wire::{VOLUNTEER_ROUTE, VOLUNTEER_ROUTE_BINDING};
use crate::proto::peer::volunteer::LOG_TARGET;
use crate::proto::peer::webrtc_path::proof::PeerProof;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use citadel_wire::udp_traversal::peer_relay::PEER_RELAY_REMOTE_ADDR;

/// Runs while the pair does, once the session has a hub: see [`keep`].
pub(crate) async fn run<R: Ratchet, T: PlatformOps>(
    ctx: Arc<P2pLinkContext<R, T>>,
    hubs: watch::Receiver<Option<Arc<VolunteerHub>>>,
) {
    if let Some(hub) = wait_for_hub(hubs, &ctx.cell).await {
        log::debug!(target: LOG_TARGET, "Volunteer routes towards {} kept", ctx.peer_cid);
        let wants = super::volunteer_wants::exchange(&ctx.app, &ctx.cell);
        futures::join!(keep(ctx.clone(), hub), wants);
    }
}

/// Holds a route for each tunnel end the hub reports towards the peer, when this session uses
/// volunteers.
pub(crate) async fn keep<R: Ratchet, T: PlatformOps>(
    ctx: Arc<P2pLinkContext<R, T>>,
    hub: Arc<VolunteerHub>,
) {
    let mut notices = hub.tunnels.subscribe(ctx.peer_cid);
    // Volunteers relay health found faulty for this peer, for a while (`relay_fault`).
    let mut avoided = AvoidedVolunteers::default();
    // Each tunnel end is tried once: a route taken, closed or refused waits for the next one.
    let mut fresh = true;
    let mut exploring = None;
    loop {
        let notice = fresh.then(|| *notices.borrow_and_update()).flatten();
        fresh = false;
        if let Some(notice) = notice.filter(|_| hub.uses_peer_relay()) {
            citadel_io::tokio::select! {
                () = hold_and_measure(&ctx, &hub, notice, &mut avoided) => {}
                changed = notices.changed() => {
                    // A newer tunnel replaces the held route, if no stage took it.
                    drop(ctx.volunteer_route.take());
                    ctx.cell.volunteer_slot().cleared();
                    match changed {
                        Ok(()) => { fresh = true; continue }
                        Err(_) => return,
                    }
                }
            }
        }
        if ctx.cell.is_closed() {
            return;
        }
        citadel_io::tokio::select! {
            changed = notices.changed() => match changed {
                Ok(()) => fresh = true,
                Err(_) => return,
            },
            () = citadel_io::time::sleep(MEASURE_EVERY) => explore(&ctx, &hub, &avoided, &mut exploring),
        }
    }
}

async fn hold_and_measure<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &Arc<VolunteerHub>,
    notice: TunnelNotice,
    avoided: &mut AvoidedVolunteers,
) {
    let Some(held) = open_route(ctx, hub, notice).await else {
        return;
    };
    let conn = match &held.path.stream {
        GenericNetworkStream::P2P(_, _, _, Some(conn), _) => conn.clone(),
        _ => return,
    };
    let epoch = held.epoch;
    let channel = held
        .path
        .volunteer
        .as_ref()
        .is_some_and(|v| v.has_channel());
    ctx.volunteer_route.hold(held);
    let slot = ctx.cell.volunteer_slot();
    loop {
        citadel_io::time::sleep(MEASURE_EVERY).await;
        // Taken by a stage: the attached route is the link's now.
        if !ctx.volunteer_route.holds(epoch) {
            return;
        }
        held_carries_vpn(ctx, hub, notice.forwarder, channel);
        let lost = conn.close_reason().is_some() || !slot.observe(epoch, |at| reading(&conn, at));
        if lost || faulty(ctx, hub, notice.forwarder, avoided) {
            ctx.volunteer_route.drop_epoch(epoch);
            slot.cleared();
            return;
        }
    }
}

/// Agrees, opens and confirms the route through `notice`'s tunnel; `None` on any failure, which
/// gives the tunnel end back.
async fn open_route<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &Arc<VolunteerHub>,
    notice: TunnelNotice,
) -> Option<HeldTunnel> {
    let mine = RouteHello::from(notice);
    let topic = ctx.app.on(VOLUNTEER_ROUTE);
    let exchange = topic.sync_exchange_payload(mine);
    let theirs: RouteHello = timeout(P2P_STAGE_TIMEOUT, exchange).await.ok()?.ok()?;
    let agreed = agree_route(&mine, &theirs)?;
    let vpn_mtu = has_vpn_channel(ctx.peer_protocol_version, hub, agreed.forwarder)
        .then_some(usize::from(agreed.mtu));
    let mut end = hub.open_endpoint(agreed.forwarder, notice.tid, vpn_mtu)?;
    let volunteer = VolunteerCarrier::of(&mut end, hub.clone(), agreed.forwarder);
    let socket = end.socket;
    let endpoint = TunnelEndpoint::new(hub.clone(), agreed.forwarder, notice.tid);
    // A route through someone else's device is always bound to the pair's session.
    if ctx.quic_proof == PeerProof::PredatesCertificates {
        return None;
    }
    let binding = QuicBinding::new(ctx.quic_proof).ok()?;
    let from_listener = listens(ctx.local_cid, ctx.peer_cid);
    let stream = match from_listener {
        true => {
            let listener = p2p_listener_over_tunnel(socket, &binding.identity, agreed.mtu).ok()?;
            timeout(P2P_STAGE_TIMEOUT, accept_one(listener))
                .await
                .ok()?
                .ok()?
        }
        false => p2p_connect_over_tunnel(socket, &binding.identity, agreed.mtu, P2P_STAGE_TIMEOUT)
            .await
            .ok()?,
    };
    let bound = binding.confirm_on(&ctx.app, VOLUNTEER_ROUTE_BINDING, &stream);
    if bound.await.ok()? != TransportBinding::Bound {
        return None;
    }
    held_carries_vpn(ctx, hub, agreed.forwarder, volunteer.has_channel());
    let epoch = ctx
        .cell
        .volunteer_slot()
        .held(agreed.forwarder, agreed.classes);
    log::info!(target: "citadel", "Holding a route to {} through volunteer {}", ctx.peer_cid, agreed.forwarder);
    Some(HeldTunnel {
        path: RelayedPath {
            stream,
            addr: TargettedSocketAddr::new_invariant(PEER_RELAY_REMOTE_ADDR),
            from_listener,
            route: P2pRoute::PeerRelay,
            relay: Default::default(),
            renewal: None,
            volunteer: Some(volunteer),
        },
        local_digest: binding.identity.digest(),
        epoch,
        endpoint,
    })
}

/// Records whether the route held through `forwarder` would carry VPN (`relay_remake` reads it):
/// it has a VPN `channel` and the volunteer's last word says it relays VPN frames.
fn held_carries_vpn<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &VolunteerHub,
    forwarder: u64,
    channel: bool,
) {
    let vpn = VolunteerVpn::of(channel, hub.relays_vpn(forwarder));
    ctx.cell.set_held_carries_vpn(vpn == VolunteerVpn::Relays);
}

/// Relay health on the held route: a fault at its volunteer (`relay_fault`) avoids that volunteer
/// for this peer, and the route is given up.
fn faulty<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &VolunteerHub,
    forwarder: u64,
    avoided: &mut AvoidedVolunteers,
) -> bool {
    let (Some(route), Some((_, cfg))) = (ctx.cell.volunteer_slot().route(), ctx.cell.path_policy())
    else {
        return false;
    };
    hub.avoid_if_faulty(
        avoided,
        forwarder,
        ctx.peer_cid,
        &route.measurement,
        cfg.sustain,
    )
}
