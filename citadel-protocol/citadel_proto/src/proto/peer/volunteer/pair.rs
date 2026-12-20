//! One managed pair's part in its session's volunteer relaying: once the session has a hub and
//! both ends are at `PEER_RELAY_SINCE`, the pair opens the control topic on its coordination
//! endpoint, carries frames both ways, and keeps the peer's facts current from its path cell:
//! the path, the route's round trip, and its largest datagram, re-read as path MTU discovery
//! changes it. When the pair ends, the peer leaves the directory and its tunnels close.

use std::sync::Arc;

use citadel_io::time::interval;
use citadel_io::tokio::sync::watch;
use netbeam::reliable_conn::ReliableOrderedStreamToTarget;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::subscription::Subscribable;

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

/// Serves the pair until it closes, its stream fails, or the session's hub goes away.
pub(crate) async fn serve(
    app: &NetworkEndpoint,
    hubs: watch::Receiver<Option<Arc<VolunteerHub>>>,
    peer: u64,
    peer_version: Option<u32>,
    cell: P2pPathCell,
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
    loop {
        citadel_io::tokio::select! {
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
                if hub.peers.update(peer, facts_of(&cell, peer_version)) {
                    hub.input(DriverInput::LegsChanged);
                }
            }
        }
    }
    hub.detach(peer);
}

/// The peer's facts as its path cell holds them now.
pub(crate) fn facts_of(cell: &P2pPathCell, version: Option<u32>) -> PeerFacts {
    PeerFacts {
        version,
        direct: cell.get() == P2pPath::Direct,
        max_datagram: cell.max_datagram(),
        rtt: cell.smoothed_rtt(),
    }
}

async fn wait_for_hub(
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
