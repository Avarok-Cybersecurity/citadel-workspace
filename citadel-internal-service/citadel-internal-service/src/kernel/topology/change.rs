//! Whether a graph differs from the last one sent: everything but what changes with every read
//! (its sequence number, its time, and each weight's age).

use citadel_internal_service_types::{LinkWeight, LiveNetworkTopology, NetworkTopologicalNode};

pub(crate) fn shape(topology: &LiveNetworkTopology<LinkWeight>) -> LiveNetworkTopology<LinkWeight> {
    let mut shape = topology.clone();
    shape.seq = 0;
    shape.timestamp = 0;
    let ageless = |node: &mut NetworkTopologicalNode<LinkWeight>| {
        for edge in &mut node.outbound_edges {
            edge.weight.age_ms = 0;
        }
        let path = node.metadata.peer_path.as_mut();
        if let Some(measured) = path.and_then(|p| p.measured.as_mut()) {
            measured.age_ms = 0;
        }
    };
    ageless(&mut shape.my_node);
    shape.nodes.iter_mut().for_each(ageless);
    shape
}
