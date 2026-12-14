use super::*;

const D: u64 = 24 * 3600;
const H: u64 = 3600;
const T0: u64 = 1_800_000_000;

fn step(now: u64, current: Option<u64>, next: Option<u64>) -> Step {
    next_step(&PRODUCTION, now, current, next)
}

#[test]
fn the_validity_period_fits_the_browsers_two_week_limit() {
    assert!(VALIDITY <= Duration::from_secs(14 * D));
    assert_eq!(Schedule::new(PRODUCTION.switch_after), Ok(PRODUCTION));
}

#[test]
fn a_schedule_that_cannot_switch_in_time_is_refused() {
    assert!(Schedule::new(Duration::ZERO).is_err());
    assert!(Schedule::new(Duration::from_secs(14 * D)).is_err());
    assert!(Schedule::new(usable_for()).is_err());
}

#[test]
fn nothing_served_mints_fresh_then_its_successor_at_once() {
    assert_eq!(step(T0, None, None), Step::MintFresh);
    assert_eq!(step(T0, Some(T0), None), Step::MintNext);
}

#[test]
fn the_successor_starts_at_the_switch() {
    assert_eq!(PRODUCTION.successor_starts(T0), T0 + 10 * D);
}

#[test]
fn with_both_it_waits_for_day_ten_then_switches() {
    let next = Some(T0 + 10 * D);
    assert_eq!(
        step(T0, Some(T0), next),
        Step::Wait(Duration::from_secs(10 * D))
    );
    assert_eq!(
        step(T0 + 9 * D, Some(T0), next),
        Step::Wait(Duration::from_secs(D))
    );
    assert_eq!(step(T0 + 10 * D, Some(T0), next), Step::Switch);
}

#[test]
fn an_expired_successor_is_replaced() {
    assert_eq!(
        step(T0 + 5 * D, Some(T0 + 5 * D), Some(T0 - 10 * D)),
        Step::MintNext
    );
}

#[test]
fn an_expired_current_switches_to_a_servable_successor() {
    assert_eq!(step(T0 + 14 * D, Some(T0), Some(T0 + 10 * D)), Step::Switch);
}

#[test]
fn an_expired_pair_mints_fresh() {
    assert_eq!(
        step(T0 + 30 * D, Some(T0), Some(T0 + 10 * D)),
        Step::MintFresh
    );
}

#[test]
fn a_current_far_in_the_future_is_unusable() {
    // The clock moved backwards past the start, by more than the backdating covers.
    assert_eq!(step(T0, Some(T0 + D), None), Step::MintFresh);
    assert_eq!(
        step(T0, Some(T0 + H / 2), Some(T0 + 10 * D)),
        Step::Wait(Duration::from_secs(10 * D + H / 2))
    );
}

/// Hour by hour for `days`: the pair announced at each hour, and the served start at each hour.
/// Every step due at `now`, as the driver applies them; bounded, so a schedule that never waits
/// fails here instead of spinning (an unbounded loop here ran for 13 hours under a mutation).
fn settle(
    schedule: &Schedule,
    now: u64,
    mut current: Option<u64>,
    mut next: Option<u64>,
) -> (Option<u64>, Option<u64>) {
    for _ in 0..=schedule.steps_to_settle() {
        match next_step(schedule, now, current, next) {
            Step::MintFresh => (current, next) = (Some(now), None),
            Step::MintNext => {
                next = Some(schedule.successor_starts(current.expect("a current to follow")))
            }
            Step::Switch => (current, next) = (next, None),
            Step::Wait(_) => return (current, next),
        }
    }
    panic!(
        "{schedule:?} took more than {} steps without waiting at {now}: {current:?} / {next:?}",
        schedule.steps_to_settle()
    );
}

fn walk(days: u64) -> Vec<(u64, u64, Option<u64>)> {
    let (mut current, mut next): (Option<u64>, Option<u64>) = (None, None);
    let mut seen = Vec::new();
    let mut now = T0;
    while now < T0 + days * D {
        (current, next) = settle(&PRODUCTION, now, current, next);
        seen.push((now, current.expect("always serving"), next));
        now += H;
    }
    seen
}

#[test]
fn the_agent_always_announces_two_hashes_and_never_mints_fresh_after_the_first() {
    let seen = walk(60);
    assert!(
        seen.iter().all(|(_, _, next)| next.is_some()),
        "a successor is always announced"
    );
    let fresh: Vec<u64> = seen
        .windows(2)
        .filter(|w| w[1].1 != w[0].1 && Some(w[1].1) != w[0].2)
        .map(|w| w[1].0)
        .collect();
    assert!(
        fresh.is_empty(),
        "every served certificate was announced the hour before: {fresh:?}"
    );
}

#[test]
fn a_page_nine_days_stale_still_holds_the_served_hash() {
    // A page stores the pair it was last told; nine days later the agent serves one of the two,
    // whenever in the rotation the page last connected.
    let seen = walk(60);
    let nine = (9 * D / H) as usize;
    for (i, (at, current, next)) in seen.iter().enumerate().take(seen.len() - nine) {
        let served_later = seen[i + nine].1;
        assert!(
            served_later == *current || Some(served_later) == *next,
            "stale from {at}: served {served_later}, page holds {current} / {next:?}"
        );
    }
}

#[test]
fn every_served_certificate_is_within_its_validity() {
    for (now, current, _) in walk(60) {
        assert!(servable(now, current), "served {current} at {now}");
    }
}

#[test]
fn every_schedule_waits_within_its_bound_from_any_slots_and_clock() {
    // Stale certificates (a machine asleep for weeks), future ones (the clock went back), and
    // every schedule `new` accepts, by the hour: each settles, and none spins.
    let mut hours: u64 = 1;
    while hours * H < usable_for().as_secs() {
        let schedule =
            Schedule::new(Duration::from_secs(hours * H)).expect("a schedule new accepts");
        let mut offset: i64 = -400 * D as i64;
        while offset < 40 * D as i64 {
            let current = T0.checked_add_signed(offset);
            for next in [
                None,
                current.map(|c| schedule.successor_starts(c)),
                Some(T0),
                Some(T0 + 20 * D),
            ] {
                settle(&schedule, T0, current, next);
            }
            offset += 11 * H as i64;
        }
        hours += 1;
    }
}
