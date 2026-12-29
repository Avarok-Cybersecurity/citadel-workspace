//! Whom an exit offered in rooms serves and tells, as its rooms change.

use super::*;

/// An exit offered to nobody by name, in room `r`, with the server's `word` on PEER.
fn in_a_room(word: Word, now: At) -> Confirmed {
    let mut one = Confirmed::default();
    one.offer_to(OfferedTo::default(), rooms(&["r"]));
    let round = one.asking(now);
    one.heard(&says(round, &[(PEER, word)]), now);
    one
}

/// Whether PEER was in the room that is off or in one that stays, only the server knows.
#[test]
fn a_room_taken_off_serves_nobody_until_the_server_answered_anew() {
    let now = At::now();
    let mut one = in_a_room(IN_ROOM, now);
    one.offer_to(OfferedTo::default(), rooms(&["r", "other"]));
    let served = Some(Standing::Served);
    assert_eq!(one.standing(PEER, now), served, "one more room");
    let before = one.asking(now);
    one.offer_to(OfferedTo::default(), rooms(&["other"]));
    let waits = Some(Standing::CouldNotCheck);
    assert_eq!(one.standing(PEER, now), waits);
    one.heard(&says(before, &[(PEER, IN_ROOM)]), now);
    assert_eq!(one.standing(PEER, now), waits, "asked before it was off");
    let round = one.asking(now);
    one.heard(&says(round, &[(PEER, IN_ROOM)]), now);
    assert_eq!(one.standing(PEER, now), served);
    one.offer_to(OfferedTo::default(), BTreeSet::new());
    assert_eq!(one.standing(PEER, now), Some(Standing::NotForYou));
    assert!(one.told().is_empty());
}

/// Named besides, a person keeps the exit whatever happens to the rooms.
#[test]
fn a_room_taken_off_leaves_those_named_served() {
    let now = At::now();
    let mut one = in_a_room(IN_ROOM, now);
    one.offer_to(OfferedTo::Chosen([PEER].into()), BTreeSet::new());
    assert_eq!(one.standing(PEER, now), Some(Standing::Served));
}

/// One not in the rooms may be in the room that was added: no refusal, which would end its asking.
#[test]
fn a_room_added_refuses_nobody_until_the_server_answered_anew() {
    let now = At::now();
    let mut one = in_a_room(YES, now);
    assert_eq!(one.standing(PEER, now), Some(Standing::NotForYou));
    one.offer_to(OfferedTo::default(), rooms(&["r", "other"]));
    assert_eq!(one.standing(PEER, now), Some(Standing::CouldNotCheck));
    let round = one.asking(now);
    one.heard(&says(round, &[(PEER, IN_ROOM)]), now);
    assert_eq!(one.standing(PEER, now), Some(Standing::Served));
}
