//! A peer's route as the nodes it runs through, as a selection names them.

use super::layout::ME;
use citadel_internal_service_types::Coordinate;

/// Where a peer's route runs: the peer's node and the nodes between.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RouteNodes {
    pub(crate) peer: Coordinate,
    pub(crate) hops: Vec<Coordinate>,
}

impl RouteNodes {
    /// The route's nodes as a selection names them (`PathSelection::hops`): this device, the
    /// nodes between, the peer.
    pub(crate) fn walk(&self) -> Vec<Coordinate> {
        let mut walk = Vec::with_capacity(self.hops.len() + 2);
        walk.push(ME);
        walk.extend(&self.hops);
        walk.push(self.peer);
        walk
    }
}
