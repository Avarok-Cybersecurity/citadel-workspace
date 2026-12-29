use super::{may_load, PeerLoad};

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

#[test]
fn a_pair_channel_goes_only_to_a_connection_no_direct_route_carries() {
    let pair = PeerLoad::Pair { carries_vpn: false };
    assert!(pair.admits(None));
    assert!(!pair.admits(Some(7)), "a direct path outranks our relay");
    assert!(PeerLoad::Route(7).admits(Some(7)));
}
