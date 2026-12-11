use super::*;

const NOW: u64 = 1_790_000_000;
const NOW_MS: u64 = NOW * 1000;

fn window(idle_for_ms: u64, busy: bool) -> WindowActivity {
    WindowActivity {
        idle_since_ms: NOW_MS - idle_for_ms,
        busy,
        reported_at: NOW - 30,
    }
}

fn quiet() -> WindowActivity {
    window(QUIET_FOR_MS, false)
}

fn s(trigger: Trigger, ready: bool, windows: Vec<WindowActivity>, auto: bool) -> Situation {
    Situation {
        trigger,
        ready,
        windows,
        now: NOW,
        auto_install: auto,
        failed_before: false,
    }
}

fn waits(situation: &Situation) -> bool {
    matches!(decide(situation), Decision::Wait(_))
}

#[test]
fn nothing_is_installed_that_is_not_ready() {
    assert!(waits(&s(Trigger::UserAsked, false, vec![], true)));
    assert!(waits(&s(Trigger::Idle, false, vec![], true)));
}

#[test]
fn the_user_may_install_from_a_busy_window_and_after_a_failure() {
    let mut asked = s(Trigger::UserAsked, true, vec![window(0, true)], false);
    asked.failed_before = true;
    assert_eq!(decide(&asked), Decision::Install);
}

#[test]
fn an_automatic_install_waits_until_every_window_has_been_quiet_for_the_period() {
    let all_quiet = s(Trigger::Idle, true, vec![quiet(), quiet()], true);
    assert_eq!(decide(&all_quiet), Decision::Install);
    let one_recent = s(
        Trigger::Idle,
        true,
        vec![quiet(), window(QUIET_FOR_MS - 1, false)],
        true,
    );
    assert_eq!(
        decide(&one_recent),
        Decision::Wait("a window was used recently")
    );
}

#[test]
fn one_busy_window_holds_an_install_back_however_long_it_has_been_untouched() {
    let busy = s(
        Trigger::Idle,
        true,
        vec![quiet(), window(QUIET_FOR_MS * 8, true)],
        true,
    );
    assert_eq!(
        decide(&busy),
        Decision::Wait("a window has a call, a transfer or unsaved work open")
    );
}

#[test]
fn a_window_that_stopped_reporting_cannot_vouch_for_its_member() {
    let mut silent = quiet();
    silent.reported_at = NOW - REPORT_STALE_AFTER_SECS - 1;
    assert_eq!(
        decide(&s(Trigger::Idle, true, vec![quiet(), silent], true)),
        Decision::Wait("a window has stopped saying whether it is in use")
    );
    silent.reported_at = NOW - REPORT_STALE_AFTER_SECS;
    assert_eq!(
        decide(&s(Trigger::Idle, true, vec![quiet(), silent], true)),
        Decision::Install
    );
}

/// Nobody's sign-in is an input: with no window open there is nobody to interrupt.
#[test]
fn with_no_window_open_an_automatic_install_goes_ahead() {
    assert_eq!(
        decide(&s(Trigger::Idle, true, vec![], true)),
        Decision::Install
    );
}

#[test]
fn automatic_installs_respect_the_setting_and_never_retry_a_failure() {
    assert!(waits(&s(Trigger::Idle, true, vec![], false)));
    let mut failed = s(Trigger::Idle, true, vec![], true);
    failed.failed_before = true;
    assert!(waits(&failed));
}
