use super::*;

fn token(connection: u128) -> DisconnectToken {
    DisconnectToken {
        cid: PEER,
        connection_id: Ticket(connection),
    }
}

/// Routes forged by an accept over `previous`, an ended route that carried `carried`.
fn routes_after(carried: u128) -> HashMap<u64, VirtualConnection<StackedRatchet>> {
    let ended = route(true, false);
    ended.forged.as_ref().unwrap().carry(Ticket(carried));
    let mut routes = routes(true, true);
    routes.get_mut(&PEER).unwrap().forged = Some(ForgedRoute::forged(
        Ticket(5),
        Some(&ended),
        ForgedBy::Accept,
    ));
    routes
}

#[test]
fn a_disconnect_of_the_connection_before_the_routes_is_a_leftover() {
    let routes = routes_after(7);
    assert!(
        ends_another_connection(&routes, PEER, Some(&token(7))),
        "the ended route carried it"
    );
    routes[&PEER].forged.as_ref().unwrap().carry(Ticket(8));
    assert!(ends_another_connection(&routes, PEER, Some(&token(7))));
    assert!(
        !ends_another_connection(&routes, PEER, Some(&token(8))),
        "the connection the routes carry"
    );
}

#[test]
fn a_genuine_disconnect_during_the_next_exchange_is_honoured() {
    assert!(
        !ends_another_connection(&routes(true, true), PEER, Some(&token(9))),
        "a connection the record never saw end is not known to be earlier"
    );
    assert!(
        !ends_another_connection(&routes_after(7), PEER, Some(&token(9))),
        "only the connection the ended route carried is known to be earlier"
    );
}

#[test]
fn an_honoured_disconnect_makes_its_copy_a_leftover_after_the_next_accept() {
    let first = route(true, true);
    let firsts = HashMap::from([(PEER, first)]);
    assert!(!ends_another_connection(&firsts, PEER, Some(&token(9))));
    connection_ended(&firsts, PEER, Some(&token(9)));
    firsts[&PEER].is_active.store(false, Ordering::SeqCst);
    let mut routes = routes(true, true);
    routes.get_mut(&PEER).unwrap().forged = Some(ForgedRoute::forged(
        Ticket(5),
        firsts.get(&PEER),
        ForgedBy::Accept,
    ));
    assert!(ends_another_connection(&routes, PEER, Some(&token(9))));
}

#[test]
fn a_connection_a_new_exchange_replaced_is_earlier() {
    let routes = routes(true, true);
    let record = routes[&PEER].forged.as_ref().unwrap();
    record.carry(Ticket(7));
    record.carry(Ticket(8));
    assert!(ends_another_connection(&routes, PEER, Some(&token(7))));
    assert!(!ends_another_connection(&routes, PEER, Some(&token(8))));
}

#[test]
fn a_disconnect_naming_no_connection_or_no_route_is_not_a_leftover() {
    let routes = routes(true, true);
    assert!(!ends_another_connection(&routes, PEER, None));
    assert!(!ends_another_connection(&routes, PEER + 1, Some(&token(7))));
    assert!(!ends_another_connection(
        &self::routes(false, true),
        PEER,
        Some(&token(7))
    ));
}

#[test]
fn a_resumed_links_routes_end_with_any_of_its_disconnects() {
    let mut routes = routes(true, true);
    routes.get_mut(&PEER).unwrap().forged = Some(ForgedRoute::forged::<StackedRatchet>(
        ACCEPT,
        None,
        ForgedBy::Resume,
    ));
    assert!(
        !ends_another_connection(&routes, PEER, Some(&token(7))),
        "the server never saw the resumed connection exchanged"
    );
}

#[test]
fn a_kept_record_keeps_the_connection_it_carries() {
    let live = route(true, true);
    live.forged.as_ref().unwrap().carry(Ticket(8));
    let mut routes = routes(true, true);
    routes.get_mut(&PEER).unwrap().forged = Some(ForgedRoute::forged(
        Ticket(5),
        Some(&live),
        ForgedBy::Accept,
    ));
    assert!(!ends_another_connection(&routes, PEER, Some(&token(8))));
    assert!(
        !ends_another_connection(&routes, PEER, Some(&token(7))),
        "never seen to end: honoured"
    );
}

#[test]
fn a_disconnect_of_the_live_connection_after_a_resume_is_honoured() {
    let live = route(true, true);
    live.forged.as_ref().unwrap().carry(Ticket(7));
    let mut routes = routes(true, true);
    routes.get_mut(&PEER).unwrap().forged = Some(ForgedRoute::forged(
        Ticket(5),
        Some(&live),
        ForgedBy::Resume,
    ));
    for resumed in [7, 11] {
        assert!(
            !ends_another_connection(&routes, PEER, Some(&token(resumed))),
            "the resumed link's connection {resumed} is the live one"
        );
    }
}
