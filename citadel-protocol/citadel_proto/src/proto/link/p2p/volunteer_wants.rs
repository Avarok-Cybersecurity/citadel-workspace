//! Each end of a pair tells the other, on the pair's own topic, whether its selection wants the
//! route both hold through a volunteer (`VolunteerSlot::mine`). The PeerRelay stage runs only once
//! both do, so a pin on one end asks the peer rather than running the stage alone; until the peer
//! agrees, that end waits on the path it is on.

use citadel_user::serialization::SyncIO;
use netbeam::reliable_conn::ReliableOrderedStreamToTarget;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::subscription::Subscribable;

use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::p2p_volunteer_slot::RouteWant;
use crate::proto::peer::volunteer::wire::VOLUNTEER_ROUTE_WANT;

/// No route want comes near this; anything larger is refused before it is decoded.
const MAX_FRAME: usize = 64;

/// Runs while the pair does, once both ends have a hub: sends this end's want whenever it
/// changes, and records the peer's.
pub(crate) async fn exchange(app: &NetworkEndpoint, cell: &P2pPathCell) {
    let topic = app.on(VOLUNTEER_ROUTE_WANT);
    let Ok(stream) = topic.initiate_subscription().await else {
        return;
    };
    let slot = cell.volunteer_slot();
    let mut mine = slot.mine();
    let mut told = None;
    loop {
        let now = *mine.borrow_and_update();
        if now != told {
            if let Some(want) = now {
                if stream.send_to_peer(&encode(want)).await.is_err() {
                    return;
                }
            }
            told = now;
        }
        citadel_io::tokio::select! {
            changed = mine.changed() => if changed.is_err() { return },
            got = stream.recv() => match got {
                Ok(frame) => match decode(&frame) {
                    Some(theirs) => slot.peer_told(theirs),
                    None => log::debug!(target: "citadel", "Dropped an unreadable route want"),
                },
                Err(_) => return,
            },
        }
    }
}

fn encode(want: RouteWant) -> Vec<u8> {
    want.serialize_to_vector()
        .expect("a route want always encodes")
}

fn decode(frame: &[u8]) -> Option<RouteWant> {
    (frame.len() <= MAX_FRAME)
        .then(|| RouteWant::deserialize_from_vector(frame).ok())
        .flatten()
}

#[cfg(test)]
#[path = "volunteer_wants_tests.rs"]
mod tests;
