use super::*;

fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

/// A report every tenth of a second of what was sent 50 ms before it.
struct Peer {
    rate: PictureRate,
    now: Instant,
}

impl Peer {
    fn new() -> Self {
        Self {
            rate: PictureRate::default(),
            now: Instant::now(),
        }
    }

    /// One that says for `seconds` that the line holds everything `wait` ms and loses `lost`,
    /// while `sent` bits a second are sent and all of them delivered.
    fn says(&mut self, seconds: u64, wait: i64, lost: f64, sent: f64) -> f64 {
        for _ in 0..seconds * 10 {
            self.now += ms(100);
            self.rate.sent(self.now, sent as usize / 80);
            self.rate.look(self.now, None);
            let told = Told {
                sent_at: self.now - ms(50),
                took_micros: 1_000_000 + wait * 1_000,
                bits_per_second: Some(sent),
                sent_bits_per_second: Some(sent),
                anew: false,
                lost,
                lost_most: false,
            };
            self.rate.told(self.now, told);
        }
        self.bits()
    }

    /// One that says nothing while 1.3 Mbit/s are sent.
    fn is_silent(&mut self, seconds: u64, round_trip: u64) -> f64 {
        for _ in 0..seconds * 10 {
            self.now += ms(100);
            self.rate.sent(self.now, 16_250);
            self.rate.look(self.now, Some(ms(round_trip)));
        }
        self.bits()
    }

    fn bits(&self) -> f64 {
        self.rate.limit(self.now).map_or(f64::INFINITY, f64::from)
    }
}

#[test]
fn a_queue_on_the_line_lowers_the_rate_below_what_the_line_delivers() {
    let mut peer = Peer::new();
    peer.says(1, 0, 0.0, 500_000.0);
    let before = peer.bits();
    assert!(peer.says(1, 100, 0.0, 400_000.0) <= 340_000.0, "{before}");
}

#[test]
fn the_rate_falls_at_once_and_rises_slowly() {
    let mut peer = Peer::new();
    peer.says(2, 0, 0.0, 1_000_000.0);
    let cut = peer.says(1, 100, 0.0, 400_000.0);
    let soon = peer.says(2, 0, 0.0, 1_000_000.0);
    assert!(soon < cut * 1.2, "{cut} to {soon}");
    let later = peer.says(20, 0, 0.0, 1_000_000.0);
    assert!(later > cut * 3.0, "{cut} to {later}");
}

#[test]
fn a_full_line_that_drops_lowers_it_and_a_line_that_loses_a_little_does_not() {
    let mut peer = Peer::new();
    let before = peer.says(2, 0, 0.0, 1_000_000.0);
    assert_eq!(peer.says(5, 0, 0.05, 1_000_000.0), before);
    assert!(peer.says(1, 0, 0.2, 800_000.0) < 700_000.0);
}

/// The most a peer can bring about while 800 kbit/s are sent.
const MOST_PRAISED: f64 = 800_000.0 * AHEAD + AHEAD_AT_LEAST;

#[test]
fn a_peer_that_praises_the_line_raises_nothing_past_what_is_sent() {
    let mut peer = Peer::new();
    assert!(peer.says(600, 0, 0.0, 800_000.0) <= MOST_PRAISED);
    // Whatever numbers it makes up.
    for (took_micros, lost) in [(i64::MIN, -5.0), (i64::MAX, f64::NAN), (0, f64::INFINITY)] {
        peer.now += ms(100);
        let told = Told {
            sent_at: peer.now,
            took_micros,
            bits_per_second: Some(f64::INFINITY),
            sent_bits_per_second: Some(800_000.0),
            anew: false,
            lost,
            lost_most: false,
        };
        peer.rate.told(peer.now, told);
        assert!((LEAST..=MOST_PRAISED).contains(&peer.bits()));
    }
}

#[test]
fn however_bad_a_peer_says_the_line_is_sound_has_its_room() {
    let mut peer = Peer::new();
    for _ in 0..20 {
        assert!(peer.says(1, 500, 1.0, 0.0) >= LEAST);
    }
}

#[test]
fn a_wait_that_outlasts_every_cut_is_the_way_there() {
    let mut peer = Peer::new();
    peer.says(5, 0, 0.0, 1_000_000.0);
    // The call moves to a route that takes 80 ms longer.
    let low = peer.says(3, 80, 0.0, 500_000.0);
    let later = peer.says(12, 80, 0.0, 1_000_000.0);
    assert!(later > low * 2.0, "{low} to {later}");
}

#[test]
fn one_late_fragment_is_not_a_queue() {
    let mut peer = Peer::new();
    let before = peer.says(2, 0, 0.0, 1_000_000.0);
    for _ in 0..10 {
        let told = Told {
            sent_at: peer.now + ms(100),
            took_micros: 1_150_000,
            bits_per_second: Some(300_000.0),
            sent_bits_per_second: Some(300_000.0),
            anew: false,
            lost: 0.0,
            lost_most: false,
        };
        peer.now += ms(100);
        peer.rate.told(peer.now, told);
        peer.says(1, 0, 0.0, 1_000_000.0);
    }
    assert!(peer.bits() >= before);
}

#[test]
fn a_transport_that_takes_nothing_for_a_while_lowers_it_twice_a_second_at_most() {
    let mut peer = Peer::new();
    for n in 0..300 {
        peer.rate.stalled(peer.now + ms(n));
    }
    assert_eq!(peer.bits(), (FIRST * CUT).floor());
}

#[test]
fn a_transport_that_is_busy_with_a_burst_is_not_a_full_line() {
    let mut peer = Peer::new();
    for n in 0..100 {
        peer.rate.stalled(peer.now + ms(n * 40));
        peer.rate.takes();
    }
    assert_eq!(peer.bits(), FIRST);
    assert_eq!(peer.rate.found(peer.now), None);
}

#[test]
fn the_picture_waits_while_there_is_a_queue_on_the_line_and_no_longer() {
    let mut peer = Peer::new();
    peer.says(1, 0, 0.0, 400_000.0);
    assert!(!peer.rate.is_full(peer.now));
    peer.says(1, 100, 0.0, 400_000.0);
    assert!(peer.rate.is_full(peer.now));
    peer.says(1, 20, 0.0, 200_000.0);
    assert!(!peer.rate.is_full(peer.now));
    // Its last word was of a queue, and then it says nothing.
    peer.says(1, 100, 0.0, 400_000.0);
    peer.is_silent(4, 40);
    assert!(!peer.rate.is_full(peer.now));
}

#[test]
fn a_peer_that_never_reports_is_not_limited_after_the_first_moment() {
    let mut peer = Peer::new();
    assert_eq!(peer.rate.lane(peer.now), DatagramLane::Paced);
    peer.is_silent(1, 40);
    assert_eq!(peer.rate.lane(peer.now), DatagramLane::Waits);
    assert_eq!(peer.rate.limit(peer.now), None);
    peer.rate.left_out();
    let told = peer.rate.found(peer.now).unwrap();
    assert!(
        f64::from(told) >= WHOLE,
        "a smaller picture may grow: {told}"
    );
    peer.rate.behind(peer.now);
    assert_eq!(peer.rate.found(peer.now), None, "not while it waits here");
}

#[test]
fn a_first_word_that_comes_late_does_not_take_the_picture_back_to_the_beginning() {
    let mut peer = Peer::new();
    peer.is_silent(2, 40);
    peer.says(1, 0, 0.0, 1_300_000.0);
    assert!(peer.bits() > 1_250_000.0, "{}", peer.bits());
    assert_eq!(peer.rate.lane(peer.now), DatagramLane::Paced);
}

#[test]
fn a_peer_that_stops_reporting_is_sent_what_it_was_and_then_soon_more() {
    let mut peer = Peer::new();
    peer.says(1, 100, 0.0, 400_000.0);
    let last = peer.bits();
    peer.is_silent(4, 40);
    assert!(peer.bits() < last * 2.0, "{last} to {}", peer.bits());
    peer.is_silent(20, 40);
    assert_eq!(peer.rate.limit(peer.now), None);
}

#[test]
fn a_peer_that_falls_silent_holds_the_picture_until_it_is_plain_that_it_will_not_report() {
    let mut peer = Peer::new();
    peer.is_silent(1, 40);
    assert!(!peer.rate.is_full(peer.now), "it never said anything");
    peer.says(1, 0, 0.0, 400_000.0);
    peer.is_silent(1, 40);
    assert!(peer.rate.is_full(peer.now));
    peer.is_silent(3, 40);
    assert!(!peer.rate.is_full(peer.now));
}

/// What the best picture takes with everything around it, and the size below it.
const WHOLE: f64 = 1_200_000.0 / 0.9 / 0.75 + 113_000.0;
const ONE_BELOW: f64 = 792_000.0 * 1.18 + 113_000.0;

#[test]
fn a_picture_made_smaller_by_the_opening_is_told_of_the_room_for_the_whole_one() {
    let mut peer = Peer::new();
    peer.says(4, 0, 0.0, ONE_BELOW);
    assert_eq!(peer.rate.found(peer.now), None, "nothing was left out");
    peer.rate.left_out();
    let told = peer.rate.found(peer.now).unwrap();
    assert!(f64::from(told) >= WHOLE, "{told}");
    // Still opening: not while it might be the rate that keeps the picture small.
    let mut peer = Peer::new();
    peer.rate.left_out();
    peer.says(1, 0, 0.0, 400_000.0);
    assert_eq!(peer.rate.found(peer.now), None);
}
