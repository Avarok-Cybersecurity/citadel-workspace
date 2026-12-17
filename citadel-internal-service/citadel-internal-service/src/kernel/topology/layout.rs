//! Where each node sits in the graph's 3-D space: this device at the centre, z the number of
//! hops from it, and each node's angle derived from its identity salted with this session's CID,
//! so a node keeps its place across snapshots and two devices' layouts do not line up. A
//! coordinate is also the node's identity in an edge, so no two nodes share one.

use citadel_internal_service_types::Coordinate;
use std::collections::HashSet;

pub(crate) const CENTRE: u16 = 32_768;
pub(crate) const ME: Coordinate = Coordinate {
    x: CENTRE,
    y: CENTRE,
    z: 0,
};
/// The distance from the centre of nodes one hop away, and of those two hops away.
const RADII: [f64; 2] = [14_000.0, 28_000.0];
/// The angle of a node is one of this many; a taken one moves to the next.
const SLOTS: u64 = 4_096;

/// Places nodes, never two on one coordinate.
pub(crate) struct Layout {
    salt: u64,
    taken: HashSet<Coordinate>,
}

impl Layout {
    pub(crate) fn new(salt: u64) -> Self {
        Self {
            salt,
            taken: HashSet::from([ME]),
        }
    }

    /// The coordinate of the node `identity` names, `depth` hops (1 or 2) from this device.
    pub(crate) fn place(&mut self, identity: u64, depth: u16) -> Coordinate {
        let radius = RADII[usize::from(depth.clamp(1, 2) - 1)];
        let start = mix(self.salt ^ identity) % SLOTS;
        (0..SLOTS)
            .map(|step| at((start + step) % SLOTS, radius, depth))
            .find(|c| self.taken.insert(*c))
            .expect("fewer nodes than slots")
    }
}

fn at(slot: u64, radius: f64, depth: u16) -> Coordinate {
    let angle = std::f64::consts::TAU * slot as f64 / SLOTS as f64;
    let axis = |v: f64| {
        (f64::from(CENTRE) + radius * v)
            .round()
            .clamp(0.0, 65_535.0) as u16
    };
    Coordinate {
        x: axis(angle.cos()),
        y: axis(angle.sin()),
        z: depth,
    }
}

/// SplitMix64's finaliser: a fixed, well-spread map from identity to angle.
fn mix(mut z: u64) -> u64 {
    z = z.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// A relay's identity from its public label (FNV-1a), so every peer through it meets one node.
pub(crate) fn label_identity(label: &str) -> u64 {
    label.bytes().fold(0xCBF2_9CE4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01B3)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_node_keeps_its_place_and_depth_sets_z() {
        let first = Layout::new(7).place(42, 2);
        assert_eq!(Layout::new(7).place(42, 2), first);
        assert_eq!(first.z, 2);
        // Control: another session's salt puts it elsewhere.
        assert_ne!(Layout::new(8).place(42, 2), first);
    }

    #[test]
    fn no_two_nodes_share_a_coordinate() {
        let mut layout = Layout::new(1);
        let placed: HashSet<_> = (0..500).map(|id| layout.place(id % 50, 1)).collect();
        assert_eq!(
            placed.len(),
            500,
            "the same identity twice is still two nodes"
        );
        assert!(!placed.contains(&ME));
    }

    #[test]
    fn relays_are_identified_by_label() {
        assert_eq!(label_identity("nyc-1"), label_identity("nyc-1"));
        assert_ne!(label_identity("nyc-1"), label_identity("nyc-2"));
    }
}
