use super::*;

fn edge(rtt_ms: f64, loss_pct: Option<f32>) -> Option<Measured> {
    Some(Measured {
        dial_ms: 30.0,
        rtt_ms,
        loss_pct,
        samples: 5,
    })
}

fn sample(session_rtt_ms: Option<f64>, edge: Option<Measured>) -> Sample {
    Sample {
        session_rtt_ms,
        edge,
    }
}

/// Runs `samples` on `carrier` from a fresh standing, one second apart, and returns each
/// decision.
fn run(carrier: Carrier, samples: &[Sample]) -> Vec<Decision> {
    let mut standing = Standing::default();
    decisions(&mut standing, carrier, Instant::now(), samples)
}

fn decisions(
    standing: &mut Standing,
    carrier: Carrier,
    from: Instant,
    samples: &[Sample],
) -> Vec<Decision> {
    let policy = AGENT_UPGRADE_POLICY;
    samples
        .iter()
        .enumerate()
        .map(|(i, s)| policy.decide(standing, carrier, s, from + Duration::from_secs(i as u64)))
        .collect()
}

#[test]
fn the_shipped_policy_is_valid_and_its_fallback_bar_is_looser() {
    let policy = AGENT_UPGRADE_POLICY.validated().unwrap();
    assert!(policy.fallback_rtt_margin_ms > policy.upgrade_rtt_margin_ms);
    assert!(policy.fallback_max_loss_pct > policy.upgrade_max_loss_pct);
    assert_eq!(policy.upgrade_max_loss_pct, 1.0);
}

#[test]
fn a_policy_that_would_flap_or_never_act_is_refused() {
    let strict_fallback = UpgradePolicy {
        fallback_rtt_margin_ms: 10.0,
        ..AGENT_UPGRADE_POLICY
    };
    assert!(strict_fallback.validated().is_err());
    let strict_loss = UpgradePolicy {
        fallback_max_loss_pct: 0.5,
        ..AGENT_UPGRADE_POLICY
    };
    assert!(strict_loss.validated().is_err());
    let never = UpgradePolicy {
        upgrade_after: 0,
        ..AGENT_UPGRADE_POLICY
    };
    assert!(never.validated().is_err());
    let unsampled = UpgradePolicy {
        sample_every: Duration::ZERO,
        ..AGENT_UPGRADE_POLICY
    };
    assert!(unsampled.validated().is_err());
}

#[test]
fn a_good_path_is_taken_only_after_enough_good_samples_running() {
    let good = sample(Some(40.0), edge(55.0, Some(0.0)));
    assert_eq!(
        run(Carrier::WebSocket, &[good.clone(), good]),
        [Decision::Stay, Decision::Upgrade]
    );
}

#[test]
fn a_bad_sample_between_good_ones_starts_the_count_again() {
    let good = sample(Some(40.0), edge(55.0, Some(0.0)));
    let slow = sample(Some(40.0), edge(61.0, Some(0.0)));
    assert_eq!(
        run(
            Carrier::WebSocket,
            &[good.clone(), slow, good.clone(), good]
        ),
        [
            Decision::Stay,
            Decision::Stay,
            Decision::Stay,
            Decision::Upgrade
        ]
    );
}

#[test]
fn loss_above_one_percent_or_unknown_is_never_taken() {
    let lossy = sample(Some(40.0), edge(41.0, Some(1.5)));
    let unknown = sample(Some(40.0), edge(41.0, None));
    let at_the_bar = sample(Some(40.0), edge(41.0, Some(1.0)));
    assert_eq!(
        run(Carrier::WebSocket, &[lossy.clone(), lossy]),
        [Decision::Stay; 2]
    );
    assert_eq!(
        run(Carrier::WebSocket, &[unknown.clone(), unknown]),
        [Decision::Stay; 2]
    );
    assert_eq!(
        run(Carrier::WebSocket, &[at_the_bar.clone(), at_the_bar])[1],
        Decision::Upgrade
    );
}

#[test]
fn nothing_is_taken_without_a_websocket_round_trip_to_hold_it_against() {
    let blind = sample(None, edge(5.0, Some(0.0)));
    let unmeasured = sample(Some(40.0), None);
    assert_eq!(
        run(Carrier::WebSocket, &[blind.clone(), blind]),
        [Decision::Stay; 2]
    );
    assert_eq!(
        run(Carrier::WebSocket, &[unmeasured.clone(), unmeasured]),
        [Decision::Stay; 2]
    );
}

/// On WebTransport, with the WebSocket's 40 ms remembered from before the move.
fn on_webtransport(samples: &[Sample]) -> Vec<Decision> {
    let mut standing = Standing::default();
    let at = Instant::now();
    let good = sample(Some(40.0), edge(45.0, Some(0.0)));
    decisions(&mut standing, Carrier::WebSocket, at, &[good]);
    decisions(&mut standing, Carrier::WebTransport, at, samples)
}

#[test]
fn a_degraded_path_is_left_only_after_enough_degraded_samples_running() {
    let slow = sample(Some(101.0), edge(100.0, Some(0.0)));
    assert_eq!(
        on_webtransport(&[slow.clone(), slow.clone(), slow]),
        [Decision::Stay, Decision::Stay, Decision::FallBack]
    );
    let lossy = sample(Some(41.0), edge(41.0, Some(6.0)));
    let gone = sample(None, None);
    assert_eq!(
        on_webtransport(&[lossy, gone.clone(), gone])[2],
        Decision::FallBack
    );
}

#[test]
fn a_path_between_the_two_bars_neither_upgrades_nor_falls_back() {
    // 30 ms over the WebSocket: worse than the upgrade bar, better than the fallback bar.
    let between = sample(Some(70.0), edge(70.0, Some(0.0)));
    assert_eq!(
        on_webtransport(&[between.clone(), between.clone(), between.clone()]),
        [Decision::Stay; 3]
    );
    let on_ws = sample(Some(40.0), edge(70.0, Some(0.0)));
    assert_eq!(
        run(Carrier::WebSocket, &[on_ws.clone(), on_ws.clone(), on_ws]),
        [Decision::Stay; 3]
    );
}

#[test]
fn one_good_sample_among_degraded_ones_keeps_the_session_where_it_is() {
    let slow = sample(Some(150.0), edge(150.0, Some(0.0)));
    let good = sample(Some(45.0), edge(45.0, Some(0.0)));
    assert_eq!(
        on_webtransport(&[slow.clone(), slow.clone(), good, slow.clone(), slow]),
        [Decision::Stay; 5]
    );
}

#[test]
fn after_going_home_nothing_is_taken_until_the_hold_down_ends() {
    let policy = AGENT_UPGRADE_POLICY;
    let mut standing = Standing::default();
    let at = Instant::now();
    standing.hold(&policy, at);
    let good = sample(Some(40.0), edge(45.0, Some(0.0)));
    let held = decisions(
        &mut standing,
        Carrier::WebSocket,
        at,
        &[good.clone(), good.clone(), good.clone()],
    );
    assert_eq!(held, [Decision::Stay; 3]);
    let later = at + policy.hold_down;
    assert_eq!(
        decisions(&mut standing, Carrier::WebSocket, later, &[good])[0],
        Decision::Upgrade,
        "the good samples counted during the hold-down are what it upgrades on"
    );
}

#[test]
fn a_server_that_takes_no_migrate_is_never_moved() {
    let policy = AGENT_UPGRADE_POLICY;
    let mut standing = Standing::default();
    standing.never();
    let good = sample(Some(40.0), edge(45.0, Some(0.0)));
    let far = Instant::now() + policy.hold_down * 10;
    let all = decisions(&mut standing, Carrier::WebSocket, far, &vec![good; 10]);
    assert!(all.iter().all(|d| *d == Decision::Stay));
    let gone = sample(None, None);
    let all = decisions(&mut standing, Carrier::WebTransport, far, &vec![gone; 10]);
    assert!(all.iter().all(|d| *d == Decision::Stay));
}
