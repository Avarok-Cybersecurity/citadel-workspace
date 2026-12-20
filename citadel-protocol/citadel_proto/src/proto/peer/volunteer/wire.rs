//! The control messages' wire form on a pair's coordination endpoint (topic
//! [`VOLUNTEER_CONTROL`]), end-to-end encrypted under the pair's ratchet. Versioned by variant, so a later revision is a new
//! variant that a node from before fails to decode and drops, never misreads.

use citadel_types::proto::volunteer::VolunteerControl;
use citadel_user::serialization::SyncIO;
use netbeam::sync::wire::Topic;
use serde::{Deserialize, Serialize};

/// The topic of the control messages, only between ends both at `PEER_RELAY_SINCE`. Next after
/// the last in `coordination`, which keeps every topic of a coordination endpoint distinct.
pub(crate) const VOLUNTEER_CONTROL: Topic = Topic::new(0x5032_000F);
/// The two ends of a tunnel tell each other what each learnt of it (`link::p2p::volunteer_route`).
pub(crate) const VOLUNTEER_ROUTE: Topic = Topic::new(0x5032_0010);
/// The route through a tunnel confirms its QUIC certificates here, apart from any stage's.
pub(crate) const VOLUNTEER_ROUTE_BINDING: Topic = Topic::new(0x5032_0011);
/// Each end tells the other whether it wants the route they hold (`link::p2p::volunteer_wants`).
pub(crate) const VOLUNTEER_ROUTE_WANT: Topic = Topic::new(0x5032_0012);

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum VolunteerWire {
    V1(VolunteerControl),
}

pub(crate) fn encode(msg: VolunteerControl) -> Vec<u8> {
    VolunteerWire::V1(msg)
        .serialize_to_vector()
        .expect("a control message always encodes")
}

/// The message in `bytes`, or `None` for anything this node cannot read: a later revision, a
/// truncated frame, or one larger than any control message.
pub(crate) fn decode(bytes: &[u8]) -> Option<VolunteerControl> {
    if bytes.len() > MAX_FRAME {
        return None;
    }
    match VolunteerWire::deserialize_from_vector(bytes).ok()? {
        VolunteerWire::V1(msg) => Some(msg),
    }
}

/// No control message comes near this; anything larger is refused before it is decoded.
pub(crate) const MAX_FRAME: usize = 256;
