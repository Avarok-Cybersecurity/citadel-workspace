//! Keeps a pair's route through a volunteer (`volunteer_route`): for each tunnel end this session
//! is told of towards the peer, agree the route with the peer, open it, confirm it, hold it and
//! measure it until a stage takes it, it closes, or a newer tunnel replaces it.

use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::timeout;
use citadel_io::tokio::sync::watch;
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use citadel_types::proto::volunteer::AvoidedVolunteers;
use citadel_types::proto::PathClasses;

use citadel_link::{Millis, PathFailure, StageFailure, TimedStage};

use super::context::P2pLinkContext;
use super::direct::accept_one;
use super::handles::OpenedRoute;
use super::resume::join_stage;
use super::sampler::reading;
use super::standby::MEASURE_EVERY;
use super::turn::RelayedPath;
use super::volunteer_route::{agree_route, listens, HeldTunnel, RouteHello, TunnelEndpoint};
use crate::proto::misc::native_connect::{p2p_connect_over_tunnel, p2p_listener_over_tunnel};
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::{P2pPath, P2pRoute};
use crate::proto::peer::quic_binding::{seen, QuicBinding, TransportBinding};
use crate::proto::peer::volunteer::hub_tunnels::TunnelNotice;
use crate::proto::peer::volunteer::hubs::VolunteerHub;
use crate::proto::peer::volunteer::pair::wait_for_hub;
use crate::proto::peer::volunteer::wire::{VOLUNTEER_ROUTE, VOLUNTEER_ROUTE_BINDING};
use crate::proto::peer::webrtc_path::proof::PeerProof;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use citadel_wire::udp_traversal::peer_relay::PEER_RELAY_REMOTE_ADDR;

/// Runs while the pair does, once the session has a hub: see [`keep`].
pub(crate) async fn run<R: Ratchet, T: PlatformOps>(
    ctx: Arc<P2pLinkContext<R, T>>,
    hubs: watch::Receiver<Option<Arc<VolunteerHub>>>,
) {
    if let Some(hub) = wait_for_hub(hubs, &ctx.cell).await {
        keep(ctx, hub).await;
    }
}

/// Holds a route for each tunnel end the hub reports towards the peer, when this session uses
/// volunteers.
pub(crate) async fn keep<R: Ratchet, T: PlatformOps>(
    ctx: Arc<P2pLinkContext<R, T>>,
    hub: Arc<VolunteerHub>,
) {
    let mut notices = hub.tunnels.subscribe(ctx.peer_cid);
    // Filled by relay health once it can tell a faulty volunteer from its leg (not yet).
    let avoided = AvoidedVolunteers::default();
    // Each tunnel end is tried once: a route taken, closed or refused waits for the next one.
    let mut fresh = true;
    loop {
        let notice = fresh.then(|| *notices.borrow_and_update()).flatten();
        fresh = false;
        if let Some(notice) = notice.filter(|_| hub.uses_peer_relay()) {
            citadel_io::tokio::select! {
                () = hold_and_measure(&ctx, &hub, notice) => {}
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
            () = citadel_io::time::sleep(MEASURE_EVERY) => explore(&ctx, &hub, &avoided),
        }
    }
}

/// Asks the best volunteer for a tunnel to the peer while the pair is on the server relay, this
/// session uses volunteers and the server's plan permits the path. The requester's limiter paces
/// the attempts; a volunteer the pair avoids for this peer is never asked.
fn explore<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &VolunteerHub,
    avoided: &AvoidedVolunteers,
) {
    let classes = ctx.cell.class_gates().on(P2pPath::PeerRelay);
    let on_relay = ctx.cell.status().path == P2pPath::ServerRelay;
    if !on_relay || classes == PathClasses::NONE || !hub.uses_peer_relay() {
        return;
    }
    if let Some(&forwarder) = hub.forwarders_to(ctx.peer_cid, avoided).first() {
        hub.ask_for_tunnel(ctx.peer_cid, forwarder, classes);
    }
}

async fn hold_and_measure<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    hub: &Arc<VolunteerHub>,
    notice: TunnelNotice,
) {
    let Some(held) = open_route(ctx, hub, notice).await else {
        return;
    };
    let conn = match &held.path.stream {
        GenericNetworkStream::P2P(_, _, _, Some(conn), _) => conn.clone(),
        _ => return,
    };
    let epoch = held.epoch;
    ctx.volunteer_route.hold(held);
    let slot = ctx.cell.volunteer_slot();
    loop {
        citadel_io::time::sleep(MEASURE_EVERY).await;
        // Taken by a stage: the attached route is the link's now.
        if !ctx.volunteer_route.holds(epoch) {
            return;
        }
        if conn.close_reason().is_some() || !slot.observe(epoch, |at| reading(&conn, at)) {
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
    let socket = hub.open_endpoint(agreed.forwarder, notice.tid)?;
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
        },
        local_digest: binding.identity.digest(),
        epoch,
        endpoint,
    })
}

/// What each end sends over the taken route before either attaches it.
const TAKEN: [u8; 4] = *b"VRTK";

/// The PeerRelay stage: takes the held route, and both ends confirm over it that each took it.
/// An end that runs the stage alone ends the route when it gives up, so the other can never take
/// it later: both ends attach it, or neither does.
pub(crate) async fn take_stage<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    stage: TimedStage,
    now: Millis,
) -> Result<OpenedRoute, PathFailure> {
    let at = stage.stage;
    let failed = |failure| PathFailure { stage: at, failure };
    let held = ctx.volunteer_route.take();
    let held = held.ok_or(failed(StageFailure::Unsupported))?;
    ctx.cell.volunteer_slot().cleared();
    let (mut path, local) = held.into_route();
    confirm_taken(&mut path.stream, stage.timeout)
        .await
        .map_err(failed)?;
    join_stage(ctx, seen(local, &path.stream), now, at).await?;
    Ok(OpenedRoute::PeerRelay(path))
}

/// Both ends took the route within `within`; otherwise this end ends it, so the other cannot
/// take it later.
pub(crate) async fn confirm_taken(
    stream: &mut GenericNetworkStream,
    within: std::time::Duration,
) -> Result<(), StageFailure> {
    let failure = match timeout(within, both_took(stream)).await {
        Ok(Ok(())) => return Ok(()),
        Ok(Err(_)) => StageFailure::Signalling,
        Err(_) => StageFailure::Timeout,
    };
    end_route(stream);
    Err(failure)
}

/// Ends a route's QUIC connection at once, for both ends.
fn end_route(stream: &GenericNetworkStream) {
    if let GenericNetworkStream::P2P(_, _, _, Some(conn), _) = stream {
        conn.close(0u32.into(), b"not taken");
    }
}

/// Whether both ends took the route: each sends [`TAKEN`] over it and reads the other's.
async fn both_took(stream: &mut GenericNetworkStream) -> std::io::Result<()> {
    use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
    stream.write_all(&TAKEN).await?;
    stream.flush().await?;
    let mut got = [0u8; TAKEN.len()];
    stream.read_exact(&mut got).await?;
    match got == TAKEN {
        true => Ok(()),
        false => Err(std::io::ErrorKind::InvalidData.into()),
    }
}
