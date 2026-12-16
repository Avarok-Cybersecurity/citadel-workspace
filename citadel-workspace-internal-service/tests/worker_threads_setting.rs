//! `INTERNAL_SERVICE_WORKER_THREADS`, read by the shipped binary before its runtime exists
//! (citadel_internal_service::worker_threads): a count starts the agent, anything else stops it
//! naming the variable. `--check-launch` runs the whole start inside the runtime and binds nothing.
#![cfg(unix)]

mod support;

use citadel_internal_service::updater::launch_check::CHECK_LAUNCH_FLAG;
use citadel_internal_service::worker_threads::WORKER_THREADS_ENV;

#[test]
fn a_named_worker_count_starts_the_agent() {
    let output = support::agent_with_env_that_exits(
        "workers-two",
        None,
        &[(WORKER_THREADS_ENV, "2")],
        &[CHECK_LAUNCH_FLAG],
    );
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{stderr}");
}

#[test]
fn a_worker_count_that_is_not_a_number_stops_the_agent_naming_the_variable() {
    let output = support::agent_with_env_that_exits(
        "workers-bad",
        None,
        &[(WORKER_THREADS_ENV, "four")],
        &[CHECK_LAUNCH_FLAG],
    );
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(!output.status.success(), "{stderr}");
    assert!(stderr.contains(WORKER_THREADS_ENV), "{stderr}");
}
