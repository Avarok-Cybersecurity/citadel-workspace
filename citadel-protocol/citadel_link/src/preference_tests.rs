use super::*;

fn bars() -> PreferenceBars {
    PreferenceBars {
        upgrade_rtt_margin: Duration::from_millis(20),
        upgrade_max_loss_permille: 10,
        upgrade_after: 2,
        fallback_rtt_margin: Duration::from_millis(60),
        fallback_max_loss_permille: 50,
        fallback_after: 3,
        hold_down: Duration::from_secs(600),
    }
}

fn ms(n: u64) -> Duration {
    Duration::from_millis(n)
}

fn sample(current: Option<u64>, candidate: Option<(u64, Option<u16>)>) -> Sample {
    Sample {
        current_rtt: current.map(ms),
        candidate: candidate.map(|(rtt, loss_permille)| Measure {
            rtt: ms(rtt),
            loss_permille,
        }),
    }
}

const GOOD: Option<(u64, Option<u16>)> = Some((45, Some(0)));

#[test]
fn a_good_candidate_is_taken_after_the_count() {
    let (bars, mut standing) = (bars(), Standing::default());
    let at = Millis(0);
    let first = bars.decide(&mut standing, Footing::Home, &sample(Some(30), GOOD), at);
    assert_eq!(first, Decision::Stay);
    let second = bars.decide(&mut standing, Footing::Home, &sample(Some(30), GOOD), at);
    assert_eq!(second, Decision::Upgrade);
}

#[test]
fn a_slow_lossy_or_unmeasured_candidate_resets_the_count() {
    let bars = bars();
    for bad in [
        Some((80, Some(0))),
        Some((45, Some(20))),
        Some((45, None)),
        None,
    ] {
        let mut standing = Standing::default();
        let good = sample(Some(30), GOOD);
        assert_eq!(
            bars.decide(&mut standing, Footing::Home, &good, Millis(0)),
            Decision::Stay
        );
        let worse = sample(Some(30), bad);
        assert_eq!(
            bars.decide(&mut standing, Footing::Home, &worse, Millis(0)),
            Decision::Stay
        );
        assert_eq!(
            bars.decide(&mut standing, Footing::Home, &good, Millis(0)),
            Decision::Stay,
            "{bad:?}"
        );
    }
}

#[test]
fn a_hold_keeps_the_link_home_until_it_ends() {
    let (bars, mut standing) = (bars(), Standing::default());
    standing.hold(&bars, Millis(0));
    let during = Millis(599_999);
    for _ in 0..5 {
        let decision = bars.decide(
            &mut standing,
            Footing::Home,
            &sample(Some(30), GOOD),
            during,
        );
        assert_eq!(decision, Decision::Stay);
    }
    let after = Millis(600_000);
    assert_eq!(
        bars.decide(&mut standing, Footing::Home, &sample(Some(30), GOOD), after),
        Decision::Upgrade
    );
}

#[test]
fn an_upgraded_link_goes_home_after_degraded_samples_running() {
    let (bars, mut standing) = (bars(), Standing::default());
    bars.decide(
        &mut standing,
        Footing::Home,
        &sample(Some(30), GOOD),
        Millis(0),
    );
    let slow = sample(Some(100), GOOD);
    assert_eq!(
        bars.decide(&mut standing, Footing::Upgraded, &slow, Millis(0)),
        Decision::Stay
    );
    assert_eq!(
        bars.decide(&mut standing, Footing::Upgraded, &slow, Millis(0)),
        Decision::Stay
    );
    assert_eq!(
        bars.decide(&mut standing, Footing::Upgraded, &slow, Millis(0)),
        Decision::FallBack
    );
}

#[test]
fn one_fine_sample_between_degraded_ones_keeps_the_link_upgraded() {
    let (bars, mut standing) = (bars(), Standing::default());
    bars.decide(
        &mut standing,
        Footing::Home,
        &sample(Some(30), GOOD),
        Millis(0),
    );
    let (slow, fine) = (sample(Some(100), GOOD), sample(Some(40), GOOD));
    for _ in 0..4 {
        bars.decide(&mut standing, Footing::Upgraded, &slow, Millis(0));
        let decision = bars.decide(&mut standing, Footing::Upgraded, &fine, Millis(0));
        assert_eq!(decision, Decision::Stay);
    }
}

#[test]
fn a_heal_forgets_the_count_but_keeps_the_hold() {
    let (bars, mut standing) = (bars(), Standing::default());
    bars.decide(
        &mut standing,
        Footing::Home,
        &sample(Some(30), GOOD),
        Millis(0),
    );
    standing.healed();
    let after_heal = bars.decide(
        &mut standing,
        Footing::Home,
        &sample(Some(30), GOOD),
        Millis(0),
    );
    assert_eq!(
        after_heal,
        Decision::Stay,
        "a count from before the heal was kept"
    );
    standing.hold(&bars, Millis(0));
    standing.healed();
    assert!(standing.is_held(Millis(1)));
}

#[test]
fn bars_that_would_flap_or_never_act_are_refused() {
    assert_eq!(bars().validate(), Ok(()));
    let stricter = PreferenceBars {
        fallback_rtt_margin: ms(10),
        ..bars()
    };
    assert_eq!(
        stricter.validate(),
        Err(BarsError::FallbackStricterThanUpgrade)
    );
    let never = PreferenceBars {
        upgrade_after: 0,
        ..bars()
    };
    assert_eq!(never.validate(), Err(BarsError::ZeroCount));
    let no_hold = PreferenceBars {
        hold_down: Duration::ZERO,
        ..bars()
    };
    assert_eq!(no_hold.validate(), Err(BarsError::ZeroHoldDown));
}
