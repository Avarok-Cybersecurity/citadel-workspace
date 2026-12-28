//! An ordinary stop of the member's agent (SIGTERM, as an update or the system ends it) with its
//! tunnel up and the kill switch on: the machine stays blocked (docs/plans/vpn/24 §24.3). The
//! agent is a process of its own, stopped by `stop::run_and_release` as the shipped binary is
//! (citadel-workspace-internal-service/src/run.rs); the helper is the shipped service over a
//! recorded machine, in the test's process.
//!
//! The last step is the check's own control: a turn-off the helper is really asked for lifts the
//! same block, so the watch would have seen one.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-linux.yml and vpn-full-tunnel.yml run the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::{AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common::stored_agent::stored_agent;
use citadel_vpn_helper_client::{status, HelperClient, HelperStatus};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use vpn_members::WITHIN;
use vpn_workspace_exit_support::outage::{leaves_by_the_exit, member_file, Ground, Names};

const NAMES: Names = Names {
    admin: common::test_user!("olive9s"),
    exit: common::test_user!("xavier9s"),
    member: common::test_user!("mia9s"),
};
const SERVER: &str = "STOPPED_AGENT_SERVER";
const STORE: &str = "STOPPED_AGENT_STORE";
const RELEASING: &str = "STOPPED_AGENT_RELEASING";
const HELPER: &str = "STOPPED_AGENT_HELPER";
/// The agent's own deadline for a stop is 2.5 s (stop.rs); past this it hangs.
const EXITS_WITHIN: Duration = Duration::from_secs(20);
/// Watched after the process is gone, for a helper still acting on what it was last sent.
const SETTLES_FOR: Duration = Duration::from_secs(2);
const HELPER_DEADLINE: Duration = Duration::from_secs(2);

/// The member's agent, as the process the test stops: nothing unless that test starts it.
#[tokio::test(flavor = "multi_thread")]
async fn the_members_agent_process() {
    let Ok(server) = std::env::var(SERVER) else {
        return;
    };
    citadel_logging::setup_log();
    let server: SocketAddr = server.parse().unwrap();
    let path = |name| PathBuf::from(std::env::var(name).unwrap());
    let file = member_file(server, &NAMES, path(HELPER));
    let (_, service, node) = stored_agent(&path(STORE), |s| {
        s.with_supervisor(AGENT_SUPERVISOR)
            .with_vpn_startup(file)
            .with_stop_on_signal()
            .with_recorded_machine()
    })
    .await
    .unwrap();
    // The shipped agent keeps no copy of its service: one here would keep its tunnel alive.
    drop(service);
    citadel_internal_service::stop::run_and_release(node)
        .await
        .unwrap();
    // The wait `run_and_release` makes while a TURN allocation is still being released.
    if std::env::var(RELEASING).is_ok() {
        tokio::time::sleep(citadel_sdk::prelude::TURN_RELEASE_TIMEOUT).await;
    }
}

struct Agent(Child);

impl Agent {
    fn start(ground: &Ground) -> Self {
        let child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "the_members_agent_process", "--nocapture"])
            .env(SERVER, ground.server.addr.to_string())
            .env(STORE, ground.stores.1.path())
            .env(HELPER, &ground.helper.socket)
            .stdin(Stdio::null())
            .spawn()
            .unwrap();
        Self(child)
    }

    fn terminate(&self) {
        let pid = i32::try_from(self.0.id()).unwrap();
        // SAFETY: a signal to the child this test started and has not waited for.
        assert_eq!(unsafe { libc::kill(pid, libc::SIGTERM) }, 0);
    }
}

impl Drop for Agent {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_ordinary_stop_of_the_agent_leaves_the_machine_blocked() {
    citadel_logging::setup_log();
    let ground = Ground::ready(&NAMES, SERVER_RECONNECT).await;
    let machine = &ground.helper.machine;
    let mut agent = Agent::start(&ground);
    let up = Instant::now();
    while ground.helper.device_v4().is_none() || machine.recorded().rules.is_none() {
        assert!(up.elapsed() < WITHIN, "the tunnel never came up");
        assert_eq!(agent.0.try_wait().unwrap(), None, "the agent ended early");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    leaves_by_the_exit(&ground.helper, &ground.egress).await;

    agent.terminate();
    let stopped = Instant::now();
    let mut lifted = None;
    let mut exited = None;
    while exited.is_none_or(|(_, at): (_, Instant)| at.elapsed() < SETTLES_FOR) {
        if lifted.is_none() && machine.recorded().rules.is_none() {
            lifted = Some(stopped.elapsed());
        }
        if exited.is_none() {
            exited = agent.0.try_wait().unwrap().map(|s| (s, Instant::now()));
            assert!(stopped.elapsed() < EXITS_WITHIN, "the agent never exited");
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    let (status_code, at) = exited.expect("exited");
    let took = at - stopped;
    assert!(
        status_code.success(),
        "it was not stopped in the ordinary way: {status_code}"
    );
    assert_eq!(
        lifted, None,
        "the block lifted this long after SIGTERM; the agent exited after {took:?}"
    );
    let held = status(&ground.helper.socket, HELPER_DEADLINE);
    assert!(
        matches!(
            held,
            HelperStatus::Ready {
                hold_left_secs: Some(_),
                ..
            }
        ),
        "the helper holds, its clock running: {held:?}"
    );

    HelperClient::stop_any_version(&ground.helper.socket, HELPER_DEADLINE).unwrap();
    assert_eq!(machine.recorded().rules, None, "a turn-off lifts it");
}
