//! A selection between this agent and a page or agent from before the pin's path and its override
//! were said.

use super::*;

fn selection() -> PathSelection {
    PathSelection {
        peer_cid: 99,
        peer: Coordinate { x: 1, y: 0, z: 0 },
        traffic_class: TrafficClassReport::Unreliable,
        category: PathCategory::OwnedRelay,
        hops: vec![],
        pinned: true,
        reason: SelectionReason::Failed,
        warning: Some(PathWarning::PinnedPathFailing),
        pinned_path: Some(PathCategory::Direct),
        overridden: Some(true),
    }
}

#[test]
fn an_older_agent_s_selection_is_read_with_the_pin_s_path_unknown() {
    let mut wire = serde_json::to_value(selection()).unwrap();
    let fields = wire.as_object_mut().unwrap();
    assert!(fields.remove("pinned_path").is_some() && fields.remove("overridden").is_some());
    let read: PathSelection = serde_json::from_value(wire).unwrap();
    assert_eq!(
        read,
        PathSelection {
            pinned_path: None,
            overridden: None,
            ..selection()
        }
    );
}
