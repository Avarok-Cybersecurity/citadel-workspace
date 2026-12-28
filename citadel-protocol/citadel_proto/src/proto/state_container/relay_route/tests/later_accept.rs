use super::*;

/// Routes forged by `ACCEPT`, live, over which the accept on `later` then came.
fn routes_with_a_later_accept(later: u128) -> HashMap<u64, VirtualConnection<StackedRatchet>> {
    let routes = routes(true, true);
    let kept = ForgedRoute::forged(Ticket(later), Some(&routes[&PEER]), ForgedBy::Accept);
    assert_eq!(kept.by(), ACCEPT, "a live route keeps its record");
    routes
}

#[test]
fn a_refusal_of_the_first_accept_leaves_routes_a_later_accept_came_over() {
    let routes = routes_with_a_later_accept(5);
    assert!(
        !end_refused_route(&routes, PEER, ACCEPT, REFUSED),
        "the exchange on the routes may be the later accept's"
    );
    assert!(admits_key_exchange(&routes, PEER));
}

#[test]
fn a_refusal_of_the_later_accept_leaves_the_routes() {
    let routes = routes_with_a_later_accept(5);
    assert!(
        !end_refused_route(&routes, PEER, Ticket(5), REFUSED),
        "the exchange on the routes may be the first accept's"
    );
    assert!(admits_key_exchange(&routes, PEER));
}

#[test]
fn routes_end_when_every_accept_over_them_was_refused() {
    for (first, second) in [(ACCEPT, Ticket(5)), (Ticket(5), ACCEPT)] {
        let routes = routes_with_a_later_accept(5);
        assert!(!end_refused_route(&routes, PEER, first, REFUSED));
        assert!(admits_key_exchange(&routes, PEER));
        assert!(end_refused_route(&routes, PEER, second, REFUSED));
        assert!(!admits_key_exchange(&routes, PEER));
    }
}

#[test]
fn a_refusal_repeated_counts_once() {
    let routes = routes_with_a_later_accept(5);
    assert!(!end_refused_route(&routes, PEER, ACCEPT, REFUSED));
    assert!(!end_refused_route(&routes, PEER, ACCEPT, REFUSED));
    assert!(admits_key_exchange(&routes, PEER));
}

#[test]
fn an_exchange_completed_after_a_refusal_keeps_the_routes_for_good() {
    let routes = routes_with_a_later_accept(5);
    assert!(!end_refused_route(&routes, PEER, ACCEPT, REFUSED));
    routes[&PEER].forged.as_ref().unwrap().complete();
    assert!(!end_refused_route(&routes, PEER, Ticket(5), REFUSED));
    assert!(admits_key_exchange(&routes, PEER));
}

#[test]
fn a_refusal_as_already_connected_leaves_the_accept_open() {
    let routes = routes(true, true);
    assert!(!end_refused_route(
        &routes,
        PEER,
        ACCEPT,
        "Already connected to peer 10"
    ));
    assert!(end_refused_route(&routes, PEER, ACCEPT, REFUSED));
}

#[test]
fn the_same_accept_again_is_not_a_later_one() {
    let routes = routes_with_a_later_accept(ACCEPT.0);
    assert!(end_refused_route(&routes, PEER, ACCEPT, REFUSED));
    assert!(!admits_key_exchange(&routes, PEER));
}

#[test]
fn a_resume_over_live_routes_is_not_a_later_accept() {
    let routes = routes(true, true);
    let _ = ForgedRoute::forged(Ticket(5), Some(&routes[&PEER]), ForgedBy::Resume);
    assert!(end_refused_route(&routes, PEER, ACCEPT, REFUSED));
}

#[test]
fn routes_forged_anew_after_an_end_know_no_later_accept() {
    let routes = routes_with_a_later_accept(5);
    let ended = &routes[&PEER];
    ended.is_active.store(false, Ordering::SeqCst);
    let fresh = ForgedRoute::forged(Ticket(6), Some(ended), ForgedBy::Accept);
    assert!(fresh.refused_by(Ticket(6)) && !fresh.refused_by(ACCEPT));
}

#[test]
fn past_the_bound_on_open_accepts_no_refusal_ends_the_routes() {
    let routes = routes(true, true);
    // The forging accept and seven more fill the record; the ninth is left out.
    let later: Vec<Ticket> = (10..18).map(Ticket).collect();
    for ticket in &later {
        let _ = ForgedRoute::forged(*ticket, Some(&routes[&PEER]), ForgedBy::Accept);
    }
    for ticket in std::iter::once(&ACCEPT).chain(&later) {
        assert!(!end_refused_route(&routes, PEER, *ticket, REFUSED));
    }
    assert!(admits_key_exchange(&routes, PEER));
}

#[test]
fn at_the_bound_every_accept_refused_ends_the_routes() {
    let routes = routes(true, true);
    let later: Vec<Ticket> = (10..17).map(Ticket).collect();
    for ticket in &later {
        let _ = ForgedRoute::forged(*ticket, Some(&routes[&PEER]), ForgedBy::Accept);
    }
    for ticket in &later {
        assert!(!end_refused_route(&routes, PEER, *ticket, REFUSED));
    }
    assert!(end_refused_route(&routes, PEER, ACCEPT, REFUSED));
}
