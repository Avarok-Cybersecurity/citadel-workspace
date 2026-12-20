//! One managed pair's part in its session's volunteer relaying: once the session has a hub and
//! both ends are at `PEER_RELAY_SINCE`, the pair opens the control topic on its coordination
//! endpoint, carries frames both ways, and keeps the peer's facts current from its path cell:
//! the path, the route's round trip, and its largest datagram, re-read as path MTU discovery
//! changes it. Its live route is the session's leg to the peer while that route is Direct, and
//! the tunnel frames its routes receive go to the hub. When the pair ends, the peer leaves the
//! directory, its leg goes, and its tunnels close.

use std::sync::Arc;

use citadel_io::time::interval;
use citadel_io::tokio::sync::watch;
use netbeam::reliable_conn::ReliableOrderedStreamToTarget;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::subscription::Subscribable;

#[cfg(not(target_family = "wasm"))]
use super::hubs::plane::SharedLeg;
#[cfg(not(target_family = "wasm"))]
use super::link::{LinkEnds, QuicLeg};
#[cfg(not(target_family = "wasm"))]
use citadel_wire::exports::Connection;

use super::driver::DriverInput;
use super::facts::PeerFacts;
use super::hubs::VolunteerHub;
use super::wire::VOLUNTEER_CONTROL;
use crate::constants::PROTOCOL_VERSION;
use crate::proto::link::p2p::sampler::SAMPLE_EVERY;
use crate::proto::peer::kex_path::all_at_peer_relay_gate;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};

/// Whether a pair with a peer on `peer_version` takes part: both ends at the gate.
pub(crate) fn takes_part(peer_version: Option<u32>) -> bool {
    all_at_peer_relay_gate([Some(*PROTOCOL_VERSION), peer_version])
}

/// What the hub's leg to the peer should become, given whether the pair's path is Direct, the
/// open live route (by its connection's id), and the leg the hub holds now.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum LegChange {
    Keep,
    Set(usize),
    Clear,
}

pub(crate) fn leg_change(direct: bool, live: Option<usize>, held: Option<usize>) -> LegChange {
    let want = live.filter(|_| direct);
    match (want, held) {
        (want, held) if want == held => LegChange::Keep,
        (Some(id), _) => LegChange::Set(id),
        (None, _) => LegChange::Clear,
    }
}

/// Brings the hub's leg to `peer` up to date; returns the leg now held.
#[cfg(not(target_family = "wasm"))]
fn refresh_leg(
    hub: &VolunteerHub,
    peer: u64,
    cell: &P2pPathCell,
    live: &watch::Receiver<Option<Connection>>,
    held: Option<usize>,
) -> Option<usize> {
    let conn = live.borrow().clone().filter(|c| c.close_reason().is_none());
    let direct = cell.get() == P2pPath::Direct;
    let change = leg_change(direct, conn.as_ref().map(Connection::stable_id), held);
    match (change, conn) {
        (LegChange::Keep, _) => held,
        (LegChange::Set(id), Some(conn)) => {
            let leg: SharedLeg = Arc::new(QuicLeg(conn));
            hub.set_leg(peer, Some(leg));
            Some(id)
        }
        (LegChange::Set(_) | LegChange::Clear, _) => {
            hub.set_leg(peer, None);
            None
        }
    }
}

/// Serves the pair until it closes, its stream fails, or the session's hub goes away.
#[cfg(not(target_family = "wasm"))]
pub(crate) async fn serve(
    app: &NetworkEndpoint,
    hubs: watch::Receiver<Option<Arc<VolunteerHub>>>,
    peer: u64,
    peer_version: Option<u32>,
    cell: P2pPathCell,
    mut ends: LinkEnds,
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
                Some(frame) if stream.send_to_peer(&frame).await.is_ok() => {}
                _ => break,
            },
            got = stream.recv() => match got {
                Ok(frame) => hub.input(DriverInput::Inbound { from: peer, frame: frame.to_vec() }),
                Err(_) => break,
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
