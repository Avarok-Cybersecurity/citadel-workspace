use super::*;

const D: u64 = 24 * 3600;
const T0: u64 = 1_800_000_000;

fn step(now: u64, current: Option<u64>, next: Option<u64>) -> Step {
    next_step(&PRODUCTION, now, current, next)
}

#[test]
fn the_validity_period_fits_the_browsers_two_week_limit() {
    assert!(VALIDITY <= Duration::from_secs(14 * D));
    assert!(PRODUCTION.switch_after < usable_for());
    assert_eq!(
        Schedule::new(PRODUCTION.mint_next_after, PRODUCTION.switch_after),
        Ok(PRODUCTION)
    );
}

#[test]
fn a_schedule_out_of_order_or_past_expiry_is_refused() {
    assert!(Schedule::new(Duration::from_secs(10 * D), Duration::from_secs(7 * D)).is_err());
    assert!(Schedule::new(Duration::from_secs(7 * D), Duration::from_secs(7 * D)).is_err());
    assert!(Schedule::new(Duration::from_secs(7 * D), Duration::from_secs(14 * D)).is_err());
}

#[test]
fn nothing_served_mints_fresh() {
    assert_eq!(step(T0, None, None), Step::MintFresh);
}

#[test]
fn a_fresh_certificate_waits_for_day_seven() {
    assert_eq!(
        step(T0, Some(T0), None),
        Step::Wait(Duration::from_secs(7 * D))
    );
    assert_eq!(
        step(T0 + 6 * D, Some(T0), None),
        Step::Wait(Duration::from_secs(D))
    );
}

#[test]
fn day_seven_mints_the_next() {
    assert_eq!(step(T0 + 7 * D, Some(T0), None), Step::MintNext);
    assert_eq!(step(T0 + 8 * D, Some(T0), None), Step::MintNext);
}

#[test]
fn with_a_next_it_waits_for_day_ten_then_switches() {
    let next = Some(T0 + 7 * D);
    assert_eq!(
        step(T0 + 7 * D, Some(T0), next),
        Step::Wait(Duration::from_secs(3 * D))
    );
    assert_eq!(step(T0 + 10 * D, Some(T0), next), Step::Switch);
}

#[test]
fn past_day_ten_without_a_next_mints_one_first() {
    // An agent that was off from day 6 to day 11: it announces before it switches.
    assert_eq!(step(T0 + 11 * D, Some(T0), None), Step::MintNext);
}

#[test]
fn an_expired_current_switches_to_a_usable_next() {
    assert_eq!(step(T0 + 14 * D, Some(T0), Some(T0 + 7 * D)), Step::Switch);
}

#[test]
fn an_expired_current_without_a_usable_next_mints_fresh() {
    assert_eq!(step(T0 + 14 * D, Some(T0), None), Step::MintFresh);
    assert_eq!(
        step(T0 + 30 * D, Some(T0), Some(T0 + 7 * D)),
        Step::MintFresh
    );
}

#[test]
fn a_certificate_from_the_future_is_unusable() {
    // The clock moved backwards past the mint.
    assert_eq!(step(T0, Some(T0 + D), None), Step::MintFresh);
    assert_eq!(step(T0 + 8 * D, Some(T0), Some(T0 + 9 * D)), Step::MintNext);
}

#[test]
fn the_switch_target_is_always_one_a_page_could_have_learned() {
    // Walk three rotations an hour at a time: every Switch promotes a next that existed earlier.
    let (mut current, mut next): (Option<u64>, Option<u64>) = (None, None);
    let mut now = T0;
    let mut switches = 0;
    while now < T0 + 30 * D {
        match step(now, current, next) {
            Step::MintFresh => {
                current = Some(now);
                next = None;
            }
            Step::MintNext => next = Some(now),
            Step::Switch => {
                let promoted = next.expect("switch without a next");
                assert!(
                    now - promoted >= 3 * D,
                    "announced for at least three days before serving"
                );
                current = next.take();
                switches += 1;
            }
            Step::Wait(d) => now += d.as_secs().min(3600),
        }
    }
    assert!(switches >= 3);
}
