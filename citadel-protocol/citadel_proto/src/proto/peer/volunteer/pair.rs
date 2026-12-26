//! One pair's part in its session's volunteer relaying: once the session has a hub and
//! both ends are at `PEER_RELAY_SINCE`, the pair opens the control topic on its coordination
//! endpoint, carries frames both ways, and keeps the peer's facts current from its path cell:
//! the path, the route's round trip, and its largest datagram, re-read as path MTU discovery
//! changes it. Its live route is the session's leg to the peer while that route is Direct, and
//! the tunnel frames its routes receive go to the hub. When the pair ends, the peer leaves the
//! directory, its leg goes, and its tunnels close.

use std::sync::Arc;

use citadel_io::time::interval;
use citadel_io::tokio::sync::watch;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::subscription::Subscribable;

use super::link::{LegId, LinkEnds, LiveRoute};

use super::driver::DriverInput;
use super::facts::PeerFacts;
use super::hubs::VolunteerHub;
use super::pair_control::PairControl;
use super::wire::VOLUNTEER_CONTROL;
use crate::constants::PROTOCOL_VERSION;
use crate::proto::link::p2p::SAMPLE_EVERY;
use crate::proto::peer::kex_path::all_at_peer_relay_gate;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};

/// Whether a pair with a peer on `peer_version` takes part: both ends at the gate.
pub(crate) fn takes_part(peer_version: Option<u32>) -> bool {
    all_at_peer_relay_gate([Some(*PROTOCOL_VERSION), peer_version])
}

/// What the hub's leg to the peer should become, given whether the pair's path is Direct, the
/// open live route (by its id), and the leg the hub holds now.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum LegChange<Id> {
    Keep,
    Set(Id),
    Clear,
}

pub(crate) fn leg_change<Id: Copy + PartialEq>(
    direct: bool,
    live: Option<Id>,
    held: Option<Id>,
) -> LegChange<Id> {
    let want = live.filter(|_| direct);
    match (want, held) {
        (want, held) if want == held => LegChange::Keep,
        (Some(id), _) => LegChange::Set(id),
        (None, _) => LegChange::Clear,
    }
}

/// Brings the hub's leg to `peer` up to date; returns the leg now held.
fn refresh_leg(
    hub: &VolunteerHub,
    peer: u64,
    cell: &P2pPathCell,
    live: &watch::Receiver<Option<LiveRoute>>,
    held: Option<LegId>,
) -> Option<LegId> {
    let route = live.borrow().clone().filter(LiveRoute::open);
    let direct = cell.get() == P2pPath::Direct;
    let change = leg_change(direct, route.as_ref().map(LiveRoute::id), held);
    match (change, route) {
        (LegChange::Keep, _) => held,
        (LegChange::Set(id), Some(route)) => {
            hub.set_leg(peer, Some(route.leg()));
            Some(id)
        }
        (LegChange::Set(_) | LegChange::Clear, _) => {
            hub.set_leg(peer, None);
            None
        }
    }
}

/// Serves the pair until it closes, its stream fails, or the session's hub goes away.
pub(crate) async fn serve(
    app: &NetworkEndpoint,
    hubs: watch::Receiver<Option<Arc<VolunteerHub>>>,
    peer: u64,
    peer_version: Option<u32>,
    cell: P2pPathCell,
    ends: LinkEnds,
) {
    let Some(hub) = wait_for_hub(hubs, &cell).await else {
        return;
    };
    let signalling = app.on(VOLUNTEER_CONTROL);
    let stream = match signalling.initiate_subscription().await {
        Ok(stream) => stream,
        Err(err) => {
            log::warn!(target: "citadel", "Volunteer control topic with {peer} did not open: {err:?}");
            return;
        }
    };
    serve_over(&stream, hub, peer, peer_version, cell, ends).await
}

/// Serves the pair over `control` until it closes, the stream ends, or the cell does.
pub(crate) async fn serve_over(
    control: &impl PairControl,
    hub: Arc<VolunteerHub>,
    peer: u64,
    peer_version: Option<u32>,
    cell: P2pPathCell,
    mut ends: LinkEnds,
) {
    let mut outbound = hub.attach(peer);
    let mut refresh = interval(SAMPLE_EVERY);
    let mut held = None;
    loop {
        citadel_io::tokio::select! {
            Some(frame) = ends.frames.recv() => hub.on_frame(peer, frame),
            Ok(()) = ends.legs.changed() => {
                held = refresh_leg(&hub, peer, &cell, &ends.legs, held);
            }
            frame = outbound.recv() => match frame {
                Some(frame) if control.send(&frame).await => {}
                _ => break,
            },
            got = control.recv() => match got {
                Some(frame) => hub.input(DriverInput::Inbound { from: peer, frame }),
                None => break,
            },
            _ = refresh.tick() => {
                if cell.is_closed() {
                    break;
                }
                held = refresh_leg(&hub, peer, &cell, &ends.legs, held);
                if hub.peers.update(peer, facts_of(&cell, peer_version)) {
                    hub.input(DriverInput::LegsChanged);
                }
                hub.peers.set_leg_loss(peer, leg_loss_of(&cell));
            }
        }
    }
    hub.detach(peer);
}

/// The peer's facts as its path cell holds them now.
/// The loss of the pair's direct route, as relay health weighs a tunnel over it; `None` off one.
pub(crate) fn leg_loss_of(cell: &P2pPathCell) -> Option<f64> {
    let direct = cell.get() == P2pPath::Direct;
    cell.measurement().loss_pct.filter(|_| direct)
}

pub(crate) fn facts_of(cell: &P2pPathCell, version: Option<u32>) -> PeerFacts {
    PeerFacts {
        version,
        direct: cell.get() == P2pPath::Direct,
        max_datagram: cell.max_datagram(),
        rtt: cell.smoothed_rtt(),
    }
}

pub(crate) async fn wait_for_hub(
    mut hubs: watch::Receiver<Option<Arc<VolunteerHub>>>,
    cell: &P2pPathCell,
) -> Option<Arc<VolunteerHub>> {
    let mut path = cell.subscribe();
    loop {
        if let Some(hub) = hubs.borrow_and_update().clone() {
            return Some(hub);
        }
        if cell.is_closed() {
            return None;
        }
        citadel_io::tokio::select! {
            changed = hubs.changed() => changed.ok()?,
            changed = path.changed() => changed.ok()?,
        }
    }
}
