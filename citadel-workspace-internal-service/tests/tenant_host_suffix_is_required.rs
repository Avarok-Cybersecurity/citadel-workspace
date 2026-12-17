//! The shipped binary refuses to start without `--tenant-host-suffix`, naming the flag and the
//! variable to set, before it binds anything; and answers `--check-launch` with the same refusal,
//! so an updating agent never installs a version its command cannot start. The control is
//! check_launch.rs's complete command, which starts.
#![cfg(unix)]

mod support;

use citadel_internal_service::updater::launch_check::CHECK_LAUNCH_FLAG;

const REFUSAL: &str = "no tenant host suffix configured";
const VARIABLE: &str = "INTERNAL_SERVICE_TENANT_HOST_SUFFIX";

#[test]
fn the_agent_will_not_start_without_the_tenant_host_suffix() {
    let output =
        support::agent_that_exits("start-ths", Some(support::TENANT_HOST_SUFFIX_FLAG), &[]);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "started without it: {stderr}");
    assert!(stderr.contains(REFUSAL), "{stderr}");
    assert!(stderr.contains(VARIABLE), "{stderr}");
}

#[test]
fn a_launch_check_without_the_tenant_host_suffix_is_answered_with_the_refusal() {
    let output = support::agent_that_exits(
        "check-ths",
        Some(support::TENANT_HOST_SUFFIX_FLAG),
        &[CHECK_LAUNCH_FLAG],
    );
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{stderr}");
    assert!(stderr.contains(REFUSAL), "{stderr}");
}
