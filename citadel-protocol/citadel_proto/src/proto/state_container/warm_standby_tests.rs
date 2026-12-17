//! Which standby can replace a lost route. The replacement itself is `route_move::move_onto`
//! (its tests: nothing unacknowledged is lost, a route the connection left is refused).

use super::*;

#[test]
fn only_an_open_undrained_standby_is_promoted() {
    assert!(promotable(true, false));
    assert!(!promotable(false, false), "its connection closed");
    assert!(!promotable(true, true), "its relay is drained");
    assert!(!promotable(false, true));
}
