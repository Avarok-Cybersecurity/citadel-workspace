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
        sessions_held: 0,
    }
}

fn signed_in(mut situation: Situation, sessions: usize) -> Situation {
    situation.sessions_held = sessions;
    situation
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

/// With nobody signed in and no window open there is nobody to interrupt and nothing to lose.
#[test]
fn with_nobody_signed_in_and_no_window_open_an_automatic_install_goes_ahead() {
    assert_eq!(
        decide(&s(Trigger::Idle, true, vec![], true)),
        Decision::Install
    );
}

/// The agent keeps sessions in memory only; after a restart a connected page hands them back.
/// With accounts signed in and no page to do that, a restart would sign everyone out.
#[test]
fn signed_in_accounts_with_no_page_to_hand_them_back_defer_an_automatic_install() {
    assert_eq!(
        decide(&signed_in(s(Trigger::Idle, true, vec![], true), 2)),
        Decision::Wait(NO_PAGE_TO_HAND_BACK)
    );
}

#[test]
fn signed_in_accounts_with_a_quiet_page_connected_install() {
    assert_eq!(
        decide(&signed_in(s(Trigger::Idle, true, vec![quiet()], true), 2)),
        Decision::Install
    );
}

/// A connected page does not lift the usual rules: it must be away and not busy.
#[test]
fn a_connected_page_still_holds_an_install_back_while_it_is_in_use() {
    assert_eq!(
        decide(&signed_in(
            s(Trigger::Idle, true, vec![window(0, false)], true),
            1
        )),
        Decision::Wait("a window was used recently")
    );
}

/// The page asked, so a page is there to hand the sessions back.
#[test]
fn the_user_may_install_with_accounts_signed_in_and_no_window_reporting() {
    assert_eq!(
        decide(&signed_in(s(Trigger::UserAsked, true, vec![], false), 3)),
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
