use super::Taps;

#[test]
fn a_pair_waits_until_a_tunnel_takes_it_and_only_the_newest_waits() {
    let mut taps = Taps::default();
    assert!(taps.follow(7).is_none());
    taps.put(7, "first");
    taps.put(7, "second");
    let (pair, _newer) = taps.follow(7).expect("waiting");
    assert_eq!(pair, "second");
    assert!(taps.follow(7).is_none(), "taken once");
}

#[test]
fn a_following_tunnel_gets_each_restored_pair() {
    let mut taps = Taps::default();
    taps.put(7, 1);
    let (_, mut newer) = taps.follow(7).unwrap();
    taps.put(7, 2);
    taps.put(7, 3);
    assert_eq!(newer.try_recv().unwrap(), 2);
    assert_eq!(newer.try_recv().unwrap(), 3);
    assert!(taps.follow(7).is_none(), "nothing waits while followed");
}

#[test]
fn a_pair_after_the_tunnel_ended_waits_for_the_next() {
    let mut taps = Taps::default();
    taps.put(7, 1);
    let (_, newer) = taps.follow(7).unwrap();
    drop(newer);
    taps.put(7, 2);
    assert_eq!(taps.follow(7).unwrap().0, 2);
}

#[test]
fn peers_are_apart() {
    let mut taps = Taps::default();
    taps.put(7, 1);
    taps.put(8, 2);
    assert_eq!(taps.follow(8).unwrap().0, 2);
    assert_eq!(taps.follow(7).unwrap().0, 1);
}
