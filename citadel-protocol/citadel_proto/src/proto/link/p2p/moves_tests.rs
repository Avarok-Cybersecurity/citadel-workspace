use std::time::Duration;

use citadel_io::tokio;
use netbeam::sync::test_utils::create_streams_with_addrs;

use super::*;
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};

const TURN: P2pRoute = P2pRoute::Turn {
    relayed_both: false,
};

pub(super) fn terms(to: Option<Leg>, on: Leg) -> Terms {
    Terms { to, on }
}

/// Both ends compute the same move from the same two terms, passing opposite `leads`.
pub(super) fn both_agreed(a: Terms, b: Terms) -> Option<Agreed> {
    let at_a = agree(a, b, true, true);
    assert_eq!(
        at_a,
        agree(b, a, false, true),
        "the two ends must agree on {a:?} / {b:?}"
    );
    at_a
}

fn both(a: Terms, b: Terms) -> Option<PathStage> {
    both_agreed(a, b).map(|agreed| agreed.stage)
}

#[test]
fn either_end_s_ask_moves_the_pair_both_ways() {
    use Leg::*;
    assert_eq!(
        both(terms(Some(Turn), Direct), terms(None, Direct)),
        Some(PathStage::Turn)
    );
    assert_eq!(
        both(terms(None, Direct), terms(Some(Turn), Direct)),
        Some(PathStage::Turn)
    );
    assert_eq!(
        both(terms(Some(Direct), Turn), terms(None, Turn)),
        Some(PathStage::Direct)
    );
    assert_eq!(
        both(terms(None, Turn), terms(Some(Direct), Turn)),
        Some(PathStage::Direct)
    );
}

#[test]
fn a_dead_turn_route_moves_onto_another_only_where_both_ends_can() {
    let (asks, on) = (terms(Some(Leg::Turn), Leg::Turn), terms(None, Leg::Turn));
    assert_eq!(both(asks, on), Some(PathStage::Turn));
    assert_eq!(both(on, asks), Some(PathStage::Turn));
    // An older end computes no move from these terms, so neither does this one.
    assert_eq!(agree(asks, on, true, false), None);
    assert_eq!(agree(on, asks, false, false), None);
}

/// One end went over to its spare when the direct route died; the other, whose network changed,
/// asks for a new relayed route. Both open it, wherever each is by then.
#[test]
fn a_new_relayed_route_is_opened_from_different_routes() {
    let (moved, spared) = (terms(Some(Leg::Turn), Leg::Direct), terms(None, Leg::Turn));
    assert_eq!(both(moved, spared), Some(PathStage::Turn));
    let spare_died = terms(Some(Leg::Turn), Leg::Turn);
    assert_eq!(both(moved, spare_died), Some(PathStage::Turn));
    let tries_direct = terms(Some(Leg::Direct), Leg::Turn);
    assert_eq!(both(spare_died, tries_direct), Some(PathStage::Turn));
    assert_eq!(both(tries_direct, spare_died), Some(PathStage::Turn));
    // An older end computes no move from these terms, and neither does an end already cut off.
    assert_eq!(agree(moved, spared, true, false), None);
    assert_eq!(both(moved, terms(None, Leg::ServerRelay)), None);
    assert_eq!(both(spare_died, terms(None, Leg::ServerRelay)), None);
}

#[test]
fn crossing_asks_follow_the_leading_end() {
    use Leg::*;
    // On Direct, the leader asks for TURN and the follower for Direct (already there): TURN.
    assert_eq!(
        both(terms(Some(Turn), Direct), terms(Some(Direct), Direct)),
        Some(PathStage::Turn)
    );
    // The other way round: the leader's ask names where the pair is, so nothing moves.
    assert_eq!(
        both(terms(Some(Direct), Direct), terms(Some(Turn), Direct)),
        None
    );
}

#[test]
fn no_move_unless_both_ends_are_on_the_same_p2p_path() {
    use Leg::*;
    // One end already fell back to the server relay: the heal, not a move, brings it back.
    assert_eq!(
        both(terms(Some(Turn), Direct), terms(None, ServerRelay)),
        None
    );
    assert_eq!(both(terms(Some(Direct), Turn), terms(None, Direct)), None);
    // Never a move onto, or off, the server relay; and no ask, no move.
    assert_eq!(
        both(terms(Some(ServerRelay), Turn), terms(None, Turn)),
        None
    );
    assert_eq!(
        both(terms(Some(Direct), ServerRelay), terms(None, ServerRelay)),
        None
    );
    assert_eq!(both(terms(None, Turn), terms(None, Turn)), None);
    // Control: the same ask from a shared P2P path does move.
    assert_eq!(
        both(terms(Some(Direct), Turn), terms(None, Turn)),
        Some(PathStage::Direct)
    );
}

/// What a move leaves is kept warm only while a call holds the connection, and never drained:
/// a TURN route by the node's keep-warm setting, a direct one (no relay to pay) always.
#[test]
fn the_route_a_move_left_is_kept_warm_only_for_a_call() {
    use super::keep::keeps_warm;
    use Leg::*;
    assert!(keeps_warm(Turn, true, true, false));
    assert!(keeps_warm(Direct, true, false, false));
    // The controls: no call, keep-warm off for a relay, a drained route, the server relay.
    assert!(!keeps_warm(Turn, false, true, false));
    assert!(!keeps_warm(Direct, false, true, false));
    assert!(!keeps_warm(Turn, true, false, false));
    assert!(!keeps_warm(Turn, true, true, true));
    assert!(!keeps_warm(Direct, true, true, true));
    assert!(!keeps_warm(ServerRelay, true, true, false));
}

/// A volunteer's route holds another member's capacity: a move never keeps it warm, even for a
/// call on a node that keeps its relays.
#[test]
fn a_volunteer_s_route_is_never_kept_warm() {
    use super::keep::keeps_warm;
    assert!(!keeps_warm(Leg::PeerRelay, true, true, false));
}

#[test]
fn turn_and_the_volunteer_s_route_move_sideways_both_ways() {
    use Leg::*;
    assert_eq!(
        both(terms(Some(PeerRelay), Turn), terms(None, Turn)),
        Some(PathStage::PeerRelay)
    );
    assert_eq!(
        both(terms(None, PeerRelay), terms(Some(Turn), PeerRelay)),
        Some(PathStage::Turn)
    );
    // Direct is never left for a volunteer, and a volunteer is left only for TURN.
    assert_eq!(
        both(terms(Some(PeerRelay), Direct), terms(None, Direct)),
        None
    );
    assert_eq!(
        both(terms(Some(Direct), PeerRelay), terms(None, PeerRelay)),
        None
    );
    // One end still on TURN while the other took the volunteer's route: the heal, not a move.
    assert_eq!(
        both(terms(Some(PeerRelay), Turn), terms(None, PeerRelay)),
        None
    );
}

#[test]
fn a_move_s_stage_names_the_path_it_puts_the_route_on() {
    use crate::proto::peer::p2p_path::P2pPath;
    assert_eq!(keep::stage_path(PathStage::Turn), Some(P2pPath::Turn));
    assert_eq!(
        keep::stage_path(PathStage::PeerRelay),
        Some(P2pPath::PeerRelay)
    );
    assert_eq!(keep::stage_path(PathStage::Direct), Some(P2pPath::Direct));
    assert_eq!(keep::stage_path(PathStage::Relay), None);
}

#[test]
fn a_dead_route_the_peer_has_left_is_ended_and_no_other() {
    let on = |on| Terms { to: None, on };
    for theirs in [Leg::ServerRelay, Leg::Turn] {
        assert!(left_behind(on(Leg::Direct), on(theirs), true));
        assert!(!left_behind(on(Leg::Direct), on(theirs), false), "it lives");
    }
    assert!(
        !left_behind(on(Leg::Direct), on(Leg::Direct), true),
        "a move follows"
    );
}

/// Each end stood on a route the other had left: neither carries the pair, so both go to meet anew.
#[test]
fn a_move_from_different_routes_that_comes_to_nothing_leaves_none_of_them() {
    let on = |on| Terms { to: None, on };
    let (direct, turn) = (on(Leg::Direct), on(Leg::Turn));
    assert!(nothing_carries(direct, turn, false, false));
    assert!(nothing_carries(turn, direct, false, false));
    assert!(!nothing_carries(direct, direct, false, false), "it stays");
    assert!(!nothing_carries(direct, turn, true, true), "both moved");
}

#[tokio::test]
async fn an_end_whose_route_ends_during_a_move_tells_the_other() {
    let (receiver, initiator) = create_streams_with_addrs().await;
    let cells = [P2pRoute::Direct, TURN].map(|route| {
        let cell = P2pPathCell::server_relayed();
        cell.set(route);
        cell
    });
    let [a, b] = cells;
    let waits = |app, cell: &P2pPathCell, from| keep::either_leaves(app, cell.clone(), from);
    let both = async {
        tokio::join!(
            waits(&initiator, &a, Leg::Direct),
            waits(&receiver, &b, Leg::Turn),
            async { b.fall_back_to_server_relay() }
        )
    };
    let told = tokio::time::timeout(Duration::from_secs(5), both).await;
    assert!(told.is_ok(), "the other end waited for a route of nobody");
}
