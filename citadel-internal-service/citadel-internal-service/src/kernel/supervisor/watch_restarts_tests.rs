//! The network watch's restart schedule and loop alert, against a manual clock.

use super::policy::{Backoff, SupervisorPolicy};
use super::shell_rig::POLICY;
use super::types::Millis;
use super::watch_restarts::{RestartLoop, WatchRestarts};
use std::time::Duration;

/// Waits of 1 s doubling to 60 s; a loop is more than 5 restarts within 10 minutes.
const RESTARTS: SupervisorPolicy = SupervisorPolicy {
    watch_restart: Backoff {
        initial: Duration::from_secs(1),
        max: Duration::from_secs(60),
    },
    watch_loop_restarts: 5,
    watch_loop_window: Duration::from_secs(600),
    ..POLICY
};

fn secs(s: u64) -> Millis {
    Millis(s * 1000)
}

/// Reopens as soon as told and dies at once each time; returns each wait, in seconds.
fn die_at_once(restarts: &mut WatchRestarts, from: u64, times: usize) -> (Vec<u64>, u64) {
    let mut now = from;
    let mut waits = Vec::new();
    for _ in 0..times {
        let at = restarts.ended(secs(now)).at.0 / 1000;
        waits.push(at - now);
        now = at;
        restarts.opened(secs(now));
    }
    (waits, now)
}

#[test]
fn the_wait_doubles_from_the_first_to_the_cap() {
    let mut restarts = WatchRestarts::new(&RESTARTS);
    let (waits, _) = die_at_once(&mut restarts, 0, 9);
    assert_eq!(waits, vec![1, 2, 4, 8, 16, 32, 60, 60, 60]);
}

#[test]
fn an_open_that_fails_backs_off_the_same_way() {
    let mut restarts = WatchRestarts::new(&RESTARTS);
    let first = restarts.ended(secs(0)).at;
    let second = restarts.ended(first).at;
    assert_eq!((first, second), (secs(1), secs(3)));
}

#[test]
fn a_watch_that_outlived_the_window_starts_the_backoff_over() {
    let mut restarts = WatchRestarts::new(&RESTARTS);
    let (_, now) = die_at_once(&mut restarts, 0, 4);
    assert_eq!(restarts.ended(secs(now + 601)).at, secs(now + 602));
}

#[test]
fn a_watch_that_did_not_outlive_the_window_keeps_its_backoff() {
    let mut restarts = WatchRestarts::new(&RESTARTS);
    let (_, now) = die_at_once(&mut restarts, 0, 4);
    assert_eq!(restarts.ended(secs(now + 599)).at, secs(now + 599 + 16));
}

#[test]
fn more_than_the_limit_within_the_window_is_alerted_once() {
    let mut restarts = WatchRestarts::new(&RESTARTS);
    let mut alerts = Vec::new();
    let mut now = 0;
    for _ in 0..20 {
        let restart = restarts.ended(secs(now));
        alerts.extend(restart.alert);
        now = restart.at.0 / 1000;
        restarts.opened(secs(now));
    }
    assert_eq!(
        alerts,
        vec![RestartLoop {
            restarts: 6,
            window: Duration::from_secs(600)
        }],
        "the sixth restart within ten minutes, and only that one"
    );
}

#[test]
fn a_loop_that_ended_is_alerted_again_when_it_starts_again() {
    let mut restarts = WatchRestarts::new(&RESTARTS);
    let (_, now) = die_at_once(&mut restarts, 0, 8);
    let calm = now + 700;
    let mut alerts = 0;
    let mut now = calm;
    for _ in 0..6 {
        let restart = restarts.ended(secs(now));
        alerts += usize::from(restart.alert.is_some());
        now = restart.at.0 / 1000;
        restarts.opened(secs(now));
    }
    assert_eq!(alerts, 1, "a new episode");
}

#[test]
fn restarts_spread_wider_than_the_window_are_not_a_loop() {
    let mut restarts = WatchRestarts::new(&RESTARTS);
    for n in 0..50 {
        let now = secs(n * 150);
        assert_eq!(restarts.ended(now).alert, None, "at {now:?}");
        restarts.opened(now);
    }
}
