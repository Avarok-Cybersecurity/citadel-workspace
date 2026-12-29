use super::*;

fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

struct Link {
    untold: Untold,
    now: Instant,
}

impl Link {
    fn new() -> Self {
        Self {
            untold: Untold::default(),
            now: Instant::now(),
        }
    }

    /// `seconds` of 1 Mbit/s with this round trip, the picture behind or not.
    fn runs(&mut self, seconds: f64, round_trip: u64, behind: bool) -> Option<f64> {
        for _ in 0..(seconds * 100.0) as u32 {
            self.now += ms(10);
            self.untold.sent(self.now, 1_250);
            if behind {
                self.untold.behind(self.now);
            }
            self.untold.look(self.now, Some(ms(round_trip)));
        }
        self.untold.limit()
    }
}

#[test]
fn an_open_line_is_never_limited_however_long_its_way_is() {
    let mut link = Link::new();
    assert_eq!(link.runs(10.0, 20, false), None);
    assert_eq!(Link::new().runs(10.0, 900, true), None, "long and steady");
}

#[test]
fn a_way_back_that_the_peer_filled_is_not_a_queue_of_this_end() {
    let mut link = Link::new();
    link.runs(2.0, 20, false);
    assert_eq!(link.runs(30.0, 400, false), None);
}

#[test]
fn one_slow_sample_or_a_picture_that_waits_a_moment_limits_nothing() {
    let mut link = Link::new();
    link.runs(2.0, 20, false);
    for _ in 0..10 {
        assert_eq!(link.runs(0.2, 500, true), None);
        assert_eq!(link.runs(1.0, 20, true), None);
    }
}

#[test]
fn a_long_round_trip_while_the_picture_waits_cuts_below_what_was_sent() {
    let mut link = Link::new();
    link.runs(2.0, 20, false);
    let limit = link.runs(0.5, 400, true).unwrap();
    assert!((650_000.0..750_000.0).contains(&limit), "{limit}");
    assert_eq!(
        link.runs(30.0, 400, true).map(|limit| limit >= LEAST),
        Some(true)
    );
}

#[test]
fn once_the_queue_is_gone_the_rate_is_soon_near_where_it_was_and_slowly_past_it() {
    let mut link = Link::new();
    link.runs(2.0, 20, false);
    let cut = link.runs(0.5, 400, true).unwrap();
    let soon = link.runs(1.5, 20, false).unwrap();
    assert!(soon > cut * 1.1 && soon < 1_000_000.0, "{cut} to {soon}");
    let later = link.runs(5.0, 20, false).unwrap();
    assert!(later < soon * 1.4, "{soon} to {later}");
    assert_eq!(link.runs(40.0, 20, false), None);
}
