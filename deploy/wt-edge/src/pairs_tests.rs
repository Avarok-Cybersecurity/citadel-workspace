use super::*;

const P: [u8; 16] = [1; 16];
const Q: [u8; 16] = [2; 16];

#[test]
fn each_side_reaches_only_the_other_side_of_its_own_pair() {
    let mut pairs = Pairs::new(8);
    assert_eq!(pairs.attach((P, Side::A), 1, "p-a"), Ok(None));
    assert_eq!(pairs.partner((P, Side::A)), None, "alone until B arrives");
    pairs.attach((P, Side::B), 2, "p-b").unwrap();
    pairs.attach((Q, Side::A), 3, "q-a").unwrap();
    assert_eq!(pairs.partner((P, Side::A)), Some("p-b"));
    assert_eq!(pairs.partner((P, Side::B)), Some("p-a"));
    assert_eq!(
        pairs.partner((Q, Side::A)),
        None,
        "never another pair's side"
    );
}

#[test]
fn the_newest_session_on_a_seat_wins_and_the_old_ones_leaving_frees_nothing() {
    let mut pairs = Pairs::new(8);
    pairs.attach((P, Side::A), 1, "old").unwrap();
    pairs.attach((P, Side::B), 2, "b").unwrap();
    assert_eq!(pairs.attach((P, Side::A), 3, "new"), Ok(Some((1, "old"))));
    pairs.detach((P, Side::A), 1);
    assert_eq!(pairs.partner((P, Side::B)), Some("new"));
    pairs.detach((P, Side::A), 3);
    assert_eq!(pairs.partner((P, Side::B)), None);
    assert_eq!(pairs.len(), 1);
}

#[test]
fn the_table_is_bounded_but_a_held_seat_can_always_be_renewed() {
    let mut pairs = Pairs::new(2);
    pairs.attach((P, Side::A), 1, ()).unwrap();
    pairs.attach((P, Side::B), 2, ()).unwrap();
    assert_eq!(pairs.attach((Q, Side::A), 3, ()), Err(Full));
    assert!(
        pairs.attach((P, Side::A), 4, ()).is_ok(),
        "a renewal takes no new seat"
    );
    pairs.detach((P, Side::B), 2);
    assert!(pairs.attach((Q, Side::A), 3, ()).is_ok());
}

const LIMITS: PairLimits = PairLimits {
    wait: Duration::from_secs(30),
    idle: Duration::from_secs(120),
    lifetime: Duration::from_secs(3600),
};

fn s(t0: Instant, alone: Option<u64>, last: u64) -> SideState {
    SideState {
        seated_at: t0,
        alone_since: alone.map(|a| t0 + Duration::from_secs(a)),
        last_datagram: t0 + Duration::from_secs(last),
    }
}

#[test]
fn a_side_alone_closes_after_the_wait_whether_never_paired_or_left() {
    let t0 = Instant::now();
    let at = |secs| t0 + Duration::from_secs(secs);
    let never = s(t0, Some(0), 0);
    assert_eq!(
        verdict(&never, &LIMITS, at(29)),
        Verdict::Continue(Duration::from_secs(1))
    );
    assert_eq!(
        verdict(&never, &LIMITS, at(30)),
        Verdict::Close(Close::Alone)
    );
    let left = s(t0, Some(100), 100);
    assert_eq!(
        verdict(&left, &LIMITS, at(129)),
        Verdict::Continue(Duration::from_secs(1))
    );
    assert_eq!(
        verdict(&left, &LIMITS, at(130)),
        Verdict::Close(Close::Alone)
    );
}

#[test]
fn a_paired_side_closes_when_idle_and_traffic_keeps_it_open() {
    let t0 = Instant::now();
    let at = |secs| t0 + Duration::from_secs(secs);
    assert_eq!(
        verdict(&s(t0, None, 0), &LIMITS, at(120)),
        Verdict::Close(Close::Idle)
    );
    assert_eq!(
        verdict(&s(t0, None, 100), &LIMITS, at(120)),
        Verdict::Continue(Duration::from_secs(100))
    );
}

#[test]
fn no_traffic_keeps_a_side_past_its_lifetime() {
    let t0 = Instant::now();
    let busy = s(t0, None, 3599);
    assert_eq!(
        verdict(&busy, &LIMITS, t0 + Duration::from_secs(3599)),
        Verdict::Continue(Duration::from_secs(1))
    );
    assert_eq!(
        verdict(&busy, &LIMITS, t0 + Duration::from_secs(3600)),
        Verdict::Close(Close::Lifetime)
    );
}
