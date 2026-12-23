use super::*;

const BOUNDS: Bounds = Bounds {
    reach: Duration::from_secs(100),
    hold: Duration::from_secs(10),
    fallback: Duration::from_secs(20),
};

fn on(path: P2pPath) -> P2pPathStatus {
    P2pPathStatus {
        path,
        relayed_both: false,
        upgrading: false,
        closed: false,
    }
}

fn s(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

fn failed(next: Next) -> bool {
    matches!(next, Next::Fail(_))
}

/// TURN, then PeerRelay held long enough to ask for the stop.
fn relayed() -> Judge {
    let mut judge = Judge::new(Mode::Volunteer, BOUNDS);
    assert_eq!(judge.see(s(0), on(P2pPath::ServerRelay)), Next::Wait);
    assert_eq!(judge.see(s(1), on(P2pPath::Turn)), Next::Wait);
    assert_eq!(judge.see(s(30), on(P2pPath::PeerRelay)), Next::Wait);
    assert_eq!(judge.tick(s(39)), Next::Wait);
    assert_eq!(judge.tick(s(40)), Next::AskVolunteerToStop);
    judge
}

#[test]
fn turn_then_peer_relay_then_back_to_turn_passes() {
    let mut judge = relayed();
    judge.volunteer_stopped(s(41));
    assert_eq!(judge.tick(s(50)), Next::Wait);
    assert!(matches!(judge.see(s(45), on(P2pPath::Turn)), Next::Pass(_)));
}

#[test]
fn a_direct_path_fails_the_lab_whose_nats_should_forbid_it() {
    let mut judge = Judge::new(Mode::Volunteer, BOUNDS);
    assert_eq!(judge.see(s(1), on(P2pPath::Turn)), Next::Wait);
    assert!(failed(judge.see(s(2), on(P2pPath::Direct))));
}

#[test]
fn a_call_that_does_not_start_on_turn_fails() {
    let mut judge = Judge::new(Mode::Volunteer, BOUNDS);
    assert!(failed(judge.see(s(1), on(P2pPath::PeerRelay))));
}

#[test]
fn leaving_peer_relay_before_the_stop_fails() {
    let mut judge = relayed();
    assert!(failed(judge.see(s(41), on(P2pPath::Turn))));
}

#[test]
fn falling_to_the_server_relay_after_the_stop_fails() {
    let mut judge = relayed();
    judge.volunteer_stopped(s(41));
    assert!(failed(judge.see(s(42), on(P2pPath::ServerRelay))));
}

#[test]
fn returning_to_peer_relay_after_the_stop_fails() {
    let mut judge = relayed();
    judge.volunteer_stopped(s(41));
    assert!(failed(judge.see(s(42), on(P2pPath::PeerRelay))));
}

#[test]
fn staying_on_peer_relay_past_the_fallback_bound_fails() {
    let mut judge = relayed();
    judge.volunteer_stopped(s(41));
    assert!(failed(judge.tick(s(61))));
}

#[test]
fn never_reaching_peer_relay_fails() {
    let mut judge = Judge::new(Mode::Volunteer, BOUNDS);
    assert_eq!(judge.see(s(1), on(P2pPath::Turn)), Next::Wait);
    assert!(failed(judge.tick(s(100))));
}

#[test]
fn a_closed_call_fails() {
    let mut judge = Judge::new(Mode::Volunteer, BOUNDS);
    let mut closed = on(P2pPath::Turn);
    closed.closed = true;
    assert!(failed(judge.see(s(1), closed)));
}

#[test]
fn without_a_volunteer_staying_on_turn_passes() {
    let mut judge = Judge::new(Mode::NoVolunteer, BOUNDS);
    assert_eq!(judge.see(s(1), on(P2pPath::Turn)), Next::Wait);
    assert_eq!(judge.tick(s(99)), Next::Wait);
    assert!(matches!(judge.tick(s(100)), Next::Pass(_)));
}

#[test]
fn without_a_volunteer_peer_relay_fails() {
    let mut judge = Judge::new(Mode::NoVolunteer, BOUNDS);
    assert_eq!(judge.see(s(1), on(P2pPath::Turn)), Next::Wait);
    assert!(failed(judge.see(s(30), on(P2pPath::PeerRelay))));
}

#[test]
fn without_a_volunteer_ending_on_the_server_relay_fails() {
    let mut judge = Judge::new(Mode::NoVolunteer, BOUNDS);
    assert_eq!(judge.see(s(1), on(P2pPath::ServerRelay)), Next::Wait);
    assert!(failed(judge.tick(s(100))));
}
