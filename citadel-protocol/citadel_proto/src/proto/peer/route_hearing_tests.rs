use super::*;

fn ms(ms: u64) -> Duration {
    Duration::from_millis(ms)
}

/// Sound every 20 ms from the start until `until`.
fn call_until(until: u64) -> Hearing {
    let mut hearing = Hearing::default();
    for at in (0..=until).step_by(20) {
        hearing.heard(at / 20 + 1, ms(at));
    }
    hearing
}

#[test]
fn a_call_that_goes_quiet_is_noticed_in_under_half_a_second() {
    let mut hearing = call_until(5_000);
    assert!(!hearing.hushed(ms(5_300)), "a lost packet or two");
    assert!(hearing.hushed(ms(5_400)));
    hearing.heard(252, ms(5_450));
    assert!(!hearing.hushed(ms(5_450)), "it is heard again");
}

#[test]
fn a_route_nobody_calls_on_is_never_hushed() {
    let mut hearing = Hearing::default();
    assert!(!hearing.hushed(ms(9_000)));
    hearing.heard(3, ms(9_000));
    assert!(!hearing.hushed(ms(9_900)), "three datagrams are no call");
    assert!(
        !call_until(5_000).hushed(ms(15_000)),
        "the call was over long ago"
    );
}

#[test]
fn a_route_under_a_call_is_looked_at_and_probed_more_often() {
    let hearing = call_until(5_000);
    assert_eq!(hearing.probe_every(ms(5_100), ms(2_000)), ms(1_000));
    assert_eq!(hearing.look_every(ms(5_100), ms(500)), ms(100));
    assert_eq!(hearing.probe_every(ms(15_000), ms(2_000)), ms(2_000));
    assert_eq!(hearing.look_every(ms(15_000), ms(500)), ms(500));
}

#[test]
fn a_doubted_path_has_four_round_trips_to_answer_within_bounds() {
    assert_eq!(doubted_answer_within(Some(ms(200))), ms(800));
    assert_eq!(doubted_answer_within(Some(ms(5))), ms(400));
    assert_eq!(doubted_answer_within(Some(ms(3_000))), ms(2_000));
    assert_eq!(doubted_answer_within(None), ms(1_000));
}
