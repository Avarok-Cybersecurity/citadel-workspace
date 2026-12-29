//! The helper dies under a person's tunnel (docs/plans/vpn/24 §24.6), with the kill switch on and
//! with it off: the page says so at once, and once a helper answers again the tunnel is back by
//! itself. Turned off while no helper answers, the VPN is not said to be off until one put
//! everything back. The helper is the shipped service in a process of its own, over a recorded
//! machine, killed with SIGKILL; its journal is on disk, so the next one finds what was in force.
//!
//! On macOS alone: the recorded machine's device is a socket pair, and Linux asks a device what it is
//! (`TUNGETIFF`). There vpn-linux.yml and vpn-full-tunnel.yml run the shipped helper instead.
#![cfg(all(feature = "vpn", target_os = "macos"))]

mod vpn_members;
mod vpn_workspace_exit_support;

use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_types::vpn::{VpnRetryReason, VpnState, VpnTurnOffWait};
use citadel_vpn_helper::server::fake_os::{serve, FakeMachine};
use citadel_vpn_helper_client::{status, HelperStatus};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;
use vpn_members::WITHIN;
use vpn_workspace_exit_support::cid_of;
use vpn_workspace_exit_support::member_machine::Watch;
use vpn_workspace_exit_support::outage::{Ground, Names};
use vpn_workspace_exit_support::person::signed_in_over;

const NAMES: Names = Names {
    admin: common::test_user!("olive5h"),
    exit: common::test_user!("xavier5h"),
    member: common::test_user!("mia5h"),
};
const SOCKET: &str = "LOST_HELPER_SOCKET";
const JOURNAL: &str = "LOST_HELPER_JOURNAL";
/// The agent looks at the helper's connection each second.
const NOTICED_WITHIN: Duration = Duration::from_secs(5);
const HELPER_DEADLINE: Duration = Duration::from_secs(2);

/// The helper, as the process the test kills: nothing unless that test starts it.
#[test]
fn the_helper_process() {
    let Ok(socket) = std::env::var(SOCKET) else {
        return;
    };
    let journal = std::env::var(JOURNAL).unwrap();
    let ended = serve(
        Path::new(&socket),
        Path::new(&journal),
        &FakeMachine::default(),
    );
    panic!("the helper stopped serving: {ended:?}");
}

struct HelperProcess {
    child: Child,
    socket: PathBuf,
}

impl HelperProcess {
    /// Once it answers, on the journal in `dir`.
    async fn start(run: &Path, journal: &Path) -> Self {
        let socket = run.join("helper.sock");
        let child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "the_helper_process", "--nocapture"])
            .env(SOCKET, &socket)
            .env(JOURNAL, journal)
            .stdin(Stdio::null())
            .spawn()
            .unwrap();
        let mut helper = Self { child, socket };
        for _ in 0..200 {
            // Only its socket is looked for: a greeting would be a caller in the agent's way.
            if std::os::unix::net::UnixStream::connect(&helper.socket).is_ok() {
                return helper;
            }
            assert_eq!(helper.child.try_wait().unwrap(), None, "it ended early");
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("the helper never listened");
    }

    fn kill(mut self) {
        self.child.kill().unwrap();
        self.child.wait().unwrap();
    }
}

impl Drop for HelperProcess {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn connected(states: &[VpnState]) -> bool {
    states.last() == Some(&VpnState::Connected)
}

fn helper_lost(states: &[VpnState]) -> bool {
    let because = Some(VpnRetryReason::HelperLost);
    states
        .iter()
        .any(|s| matches!(s, VpnState::Reconnecting { because: b, .. } if *b == because))
}

#[tokio::test(flavor = "multi_thread")]
async fn a_helper_killed_under_a_tunnel_is_noticed_and_the_tunnel_comes_back() {
    citadel_logging::setup_log();
    let ground = Ground::ready(&NAMES, SERVER_RECONNECT).await;
    let exit = cid_of(&ground.exit, NAMES.exit).expect("signed in");
    let (run, journal) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let mut helper = HelperProcess::start(run.path(), journal.path()).await;
    let person = signed_in_over(&ground, &NAMES, helper.socket.clone()).await;
    let (member, me) = (&person.agent, person.cid);
    let watch = Watch::states(member.clone(), me);

    for block in [true, false] {
        let before = watch.seen();
        member.turn_vpn_on(me, exit, block).await;
        watch.until(before, WITHIN, connected).await;

        let before = watch.seen();
        helper.kill();
        watch.until(before, NOTICED_WITHIN, helper_lost).await;
        assert_ne!(member.vpn_tunnel_state_of(me), Some(VpnState::Connected));
        helper = HelperProcess::start(run.path(), journal.path()).await;
        watch.until(before, WITHIN, connected).await;
    }

    // Turned off while nobody answers: not off until the next helper put everything back.
    helper.kill();
    member.turn_vpn_off(me).await;
    let before = watch.seen().saturating_sub(1);
    let silent = VpnState::TurningOff {
        because: Some(VpnTurnOffWait::HelperNotAnswering),
    };
    watch
        .until(before, NOTICED_WITHIN, |s| s.contains(&silent))
        .await;
    assert_ne!(member.vpn_tunnel_state_of(me), Some(VpnState::Off));
    let helper = HelperProcess::start(run.path(), journal.path()).await;
    watch
        .until(before, WITHIN, |s| s.last() == Some(&VpnState::Off))
        .await;
    let left = status(&helper.socket, HELPER_DEADLINE);
    assert!(
        matches!(
            left,
            HelperStatus::Ready {
                hold_left_secs: None,
                ..
            }
        ),
        "nothing stays blocked: {left:?}"
    );
}
