use super::*;

fn at(nonce: char, relay: &str) -> PairCoordinates {
    PairCoordinates {
        nonce: nonce.to_string().repeat(32),
        relay_id: relay.into(),
    }
}

fn pair(c: &PairCoordinates) -> DatagramPair {
    DatagramPair::Pair {
        nonce: c.nonce.clone(),
        relay_id: c.relay_id.clone(),
    }
}

/// A Leader that wants a pair mints, proposes, and sits down only once both agreed.
fn leader_up(c: &PairCoordinates) -> PairShell {
    let mut leader = PairShell::new(true);
    assert_eq!(leader.step(PairEvent::Wanted), vec![PairStep::MintOpening]);
    assert_eq!(
        leader.step(PairEvent::Minted(Some(c.clone()))),
        vec![PairStep::Propose(pair(c))],
        "minted, not seated: the opener sits down on the agreement"
    );
    let take = PairStep::TakeSeat {
        coordinates: c.clone(),
        minted: true,
    };
    assert_eq!(leader.step(PairEvent::Agreed(pair(c))), vec![take]);
    assert_eq!(leader.step(PairEvent::SeatTaken(true)), vec![]);
    leader
}

#[test]
fn a_losers_want_crossing_the_leaders_pair_ends_in_one_pair_with_one_mint() {
    let c = at('a', "turn1");
    let mut loser = PairShell::new(false);
    assert_eq!(
        loser.step(PairEvent::Wanted),
        vec![PairStep::Propose(DatagramPair::Wanted)],
        "a Loser never mints"
    );
    let _leader = leader_up(&c);
    // The negotiator merges the crossing to the Leader's pair; the Loser asks for its seat.
    let take = PairStep::TakeSeat {
        coordinates: c.clone(),
        minted: false,
    };
    assert_eq!(loser.step(PairEvent::Agreed(pair(&c))), vec![take]);
}

#[test]
fn an_agreed_want_has_the_leader_open_and_the_loser_wait() {
    let mut leader = PairShell::new(true);
    let mut loser = PairShell::new(false);
    assert_eq!(
        leader.step(PairEvent::Agreed(DatagramPair::Wanted)),
        vec![PairStep::MintOpening]
    );
    assert_eq!(loser.step(PairEvent::Agreed(DatagramPair::Wanted)), vec![]);
}

#[test]
fn a_refused_seat_is_proposed_as_no_pair_and_never_reported_as_a_failure() {
    let mut leader = PairShell::new(true);
    leader.step(PairEvent::Wanted);
    assert_eq!(
        leader.step(PairEvent::Minted(None)),
        vec![PairStep::Propose(DatagramPair::None)]
    );
    assert!(!leader.is_closed(), "the negotiation stays open");
}

#[test]
fn two_ends_failing_together_make_one_new_attempt_and_the_leader_gives_up_after_three() {
    let c = at('a', "turn1");
    let mut leader = leader_up(&c);
    leader.step(PairEvent::SeatEnded(SeatEnded::Alone));
    let mut loser = PairShell::new(false);
    loser.step(PairEvent::Agreed(pair(&c)));
    assert_eq!(
        loser.step(PairEvent::SeatTaken(false)),
        vec![PairStep::CloseSeat],
        "the Loser does not try again by itself"
    );

    let mut leader = PairShell::new(true);
    leader.step(PairEvent::Wanted);
    for attempt in 1..=PAIR_ATTEMPTS {
        let c = at(char::from(b'a' + attempt), "turn1");
        leader.step(PairEvent::Minted(Some(c.clone())));
        leader.step(PairEvent::Agreed(pair(&c)));
        let next = leader.step(PairEvent::SeatTaken(false));
        let expected = match attempt < PAIR_ATTEMPTS {
            true => vec![PairStep::CloseSeat, PairStep::MintOpening],
            false => vec![PairStep::CloseSeat, PairStep::Propose(DatagramPair::None)],
        };
        assert_eq!(next, expected, "attempt {attempt}");
    }
}

#[test]
fn a_leader_takes_only_the_seat_it_minted() {
    let mut leader = PairShell::new(true);
    leader.step(PairEvent::Wanted);
    leader.step(PairEvent::Minted(Some(at('a', "turn1"))));
    assert_eq!(
        leader.step(PairEvent::Agreed(pair(&at('b', "turn2")))),
        vec![]
    );
}

#[test]
fn the_hour_is_renewed_and_the_renewals_replacement_is_nothing_but_a_stranger_gives_up() {
    let c = at('a', "turn1");
    let mut leader = leader_up(&c);
    assert_eq!(
        leader.step(PairEvent::SeatEnded(SeatEnded::Lifetime)),
        vec![PairStep::Renew(c.clone())]
    );
    assert_eq!(
        leader.step(PairEvent::SeatEnded(SeatEnded::Replaced)),
        vec![]
    );
    assert_eq!(
        leader.step(PairEvent::RenewDue),
        vec![PairStep::Renew(c.clone())]
    );
    assert_eq!(
        leader.step(PairEvent::SeatEnded(SeatEnded::Replaced)),
        vec![]
    );
    assert_eq!(
        leader.step(PairEvent::SeatEnded(SeatEnded::Replaced)),
        vec![PairStep::CloseSeat, PairStep::Propose(DatagramPair::None)],
        "replaced when no renewal of ours was under way"
    );
}

#[test]
fn an_idle_seat_falls_back_and_the_leader_says_no_pair() {
    let c = at('a', "turn1");
    let mut leader = leader_up(&c);
    assert_eq!(
        leader.step(PairEvent::SeatEnded(SeatEnded::Idle)),
        vec![PairStep::CloseSeat, PairStep::Propose(DatagramPair::None)]
    );
    let mut loser = PairShell::new(false);
    loser.step(PairEvent::Agreed(pair(&c)));
    loser.step(PairEvent::SeatTaken(true));
    assert_eq!(
        loser.step(PairEvent::SeatEnded(SeatEnded::Idle)),
        vec![PairStep::CloseSeat]
    );
    assert_eq!(loser.step(PairEvent::Agreed(DatagramPair::None)), vec![]);
}

#[test]
fn a_drop_closes_the_seat_and_ends_pair_negotiation_only() {
    let c = at('a', "turn1");
    let mut leader = leader_up(&c);
    assert_eq!(leader.step(PairEvent::Dropped), vec![PairStep::CloseSeat]);
    assert!(leader.is_closed());
    assert_eq!(leader.step(PairEvent::Wanted), vec![]);
    assert_eq!(leader.step(PairEvent::RenewDue), vec![]);
}
