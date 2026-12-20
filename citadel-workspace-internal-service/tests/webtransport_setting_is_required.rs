//! The shipped binary refuses to start without `--webtransport`, naming the flag and the
//! variable to set, before it binds anything; and answers `--check-launch` with the same
//! refusal, so an updating agent never installs a version its command cannot start. The
//! control is check_launch.rs's complete command (`--webtransport off`), which starts.
#![cfg(unix)]

mod support;

use citadel_internal_service::updater::launch_check::CHECK_LAUNCH_FLAG;

const REFUSAL: &str = "no --webtransport configured";
const VARIABLE: &str = "INTERNAL_SERVICE_WEBTRANSPORT";

#[test]
fn the_agent_will_not_start_without_the_webtransport_setting() {
    let output = support::agent_that_exits("start-wt", Some(support::WEBTRANSPORT_FLAG), &[]);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "started without it: {stderr}");
    assert!(stderr.contains(REFUSAL), "{stderr}");
    assert!(stderr.contains(VARIABLE), "{stderr}");
}

#[test]
fn a_launch_check_refuses_a_missing_or_unknown_webtransport_setting() {
    let missing = support::agent_that_exits(
        "check-wt",
        Some(support::WEBTRANSPORT_FLAG),
        &[CHECK_LAUNCH_FLAG],
    );
    let stderr = String::from_utf8_lossy(&missing.stderr);
    assert!(!missing.status.success(), "{stderr}");
    assert!(stderr.contains(REFUSAL), "{stderr}");

    let unknown = support::agent_that_exits(
        "check-wt-on",
        Some(support::WEBTRANSPORT_FLAG),
        &[support::WEBTRANSPORT_FLAG, "on", CHECK_LAUNCH_FLAG],
    );
    let stderr = String::from_utf8_lossy(&unknown.stderr);
    assert!(!unknown.status.success(), "{stderr}");
    assert!(stderr.contains("invalid --webtransport"), "{stderr}");

    let measure = support::agent_that_exits(
        "check-wt-measure",
        Some(support::WEBTRANSPORT_FLAG),
        &[support::WEBTRANSPORT_FLAG, "measure", CHECK_LAUNCH_FLAG],
    );
    assert!(
        measure.status.success(),
        "{}",
        String::from_utf8_lossy(&measure.stderr)
    );
}
