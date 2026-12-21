//! Which standby replaces a lost route without a revival. The replacement itself is
//! `route_move::move_onto` (its tests: nothing unacknowledged is lost, a route the connection
//! left is refused).

use super::*;

#[test]
fn only_a_live_standby_replaces_the_current_route() {
    assert!(live_promotable(Some(7), Some(true), 7));
    assert!(
        !live_promotable(Some(7), Some(true), 8),
        "not the current route"
    );
    assert!(!live_promotable(None, Some(true), 7), "no current route");
    assert!(
        !live_promotable(Some(7), Some(false), 7),
        "a standby needing revival"
    );
    assert!(!live_promotable(Some(7), None, 7), "no standby");
}
