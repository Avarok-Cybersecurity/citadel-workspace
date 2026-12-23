use super::may_load;

#[test]
fn a_loader_gives_its_channel_only_to_the_connection_still_on_its_route() {
    assert!(may_load(7, Some(7)));
}

#[test]
fn a_loader_for_a_route_the_connection_never_took_or_left_loads_nothing() {
    // A duplicate the tie-breaker refused, or a route a move or a new connection replaced.
    assert!(!may_load(7, Some(8)));
    // The connection has no direct route now (it fell back to the server relay) or is gone.
    assert!(!may_load(7, None));
}
