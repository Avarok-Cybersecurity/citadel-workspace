use super::super::other_end::OtherEnd::{Peer, Server};
use super::Taps;

#[test]
fn a_pair_waits_until_a_tunnel_takes_it_and_only_the_newest_waits() {
    let mut taps = Taps::default();
    assert!(taps.follow(Peer(7)).is_none());
    taps.put(Peer(7), "first");
    taps.put(Peer(7), "second");
    let (pair, _newer) = taps.follow(Peer(7)).expect("waiting");
    assert_eq!(pair, "second");
    assert!(taps.follow(Peer(7)).is_none(), "taken once");
}

#[test]
fn a_following_tunnel_gets_each_restored_pair() {
    let mut taps = Taps::default();
    taps.put(Peer(7), 1);
    let (_, mut newer) = taps.follow(Peer(7)).unwrap();
    taps.put(Peer(7), 2);
    taps.put(Peer(7), 3);
    assert_eq!(newer.try_recv().unwrap(), 2);
    assert_eq!(newer.try_recv().unwrap(), 3);
    assert!(
        taps.follow(Peer(7)).is_none(),
        "nothing waits while followed"
    );
}

#[test]
fn a_pair_after_the_tunnel_ended_waits_for_the_next() {
    let mut taps = Taps::default();
    taps.put(Peer(7), 1);
    let (_, newer) = taps.follow(Peer(7)).unwrap();
    drop(newer);
    taps.put(Peer(7), 2);
    assert_eq!(taps.follow(Peer(7)).unwrap().0, 2);
}

#[test]
fn the_server_and_each_peer_are_apart() {
    let mut taps = Taps::default();
    taps.put(Server, 0);
    taps.put(Peer(7), 1);
    taps.put(Peer(8), 2);
    assert_eq!(taps.follow(Peer(8)).unwrap().0, 2);
    assert_eq!(taps.follow(Peer(7)).unwrap().0, 1);
    assert_eq!(taps.follow(Server).unwrap().0, 0);
}

#[test]
fn arrivals_name_each_peer_whose_pair_waits_those_waiting_first() {
    let mut taps = Taps::default();
    taps.put(Peer(7), 1);
    let mut arrivals = taps.arrivals();
    assert_eq!(arrivals.try_recv().unwrap(), Peer(7), "already waiting");
    let (_, _following) = taps.follow(Peer(7)).unwrap();
    taps.put(Peer(7), 2);
    assert!(
        arrivals.try_recv().is_err(),
        "a followed peer's pair goes to its follower"
    );
    taps.put(Peer(8), 3);
    assert_eq!(arrivals.try_recv().unwrap(), Peer(8));
}
