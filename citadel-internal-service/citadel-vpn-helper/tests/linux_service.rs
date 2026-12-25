//! The helper binary as the service runs it, driven through the agent's client (06 §6.1): the
//! caller check, the greeting, a Plan applied and the device received, the kill switch when the
//! agent's connection drops, a stop. Root, in the namespaces of `common`; the CI job runs it.
#![cfg(target_os = "linux")]

mod common;

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{encode, Refusal, Request, HELPER_PROTOCOL};
use citadel_vpn_helper_client::{status, HelperClient, HelperError, HelperStatus};

use common::child::in_client;
use common::*;

const RUN: &str = "/tmp/cvh-run";
const WAIT: Duration = Duration::from_secs(10);

fn socket() -> std::path::PathBuf {
    Path::new(RUN).join("helper.sock")
}

fn start_helper(callers: &str) -> Running {
    sh(&format!("rm -rf {RUN} && mkdir -m 0755 {RUN}"));
    std::fs::write(Path::new(RUN).join("callers"), callers).unwrap();
    let helper = Path::new(env!("CARGO_BIN_EXE_citadel-vpn-helper"));
    let mut child = in_client(helper)
        .args(["serve", "--socket"])
        .arg(socket())
        .args(["--journal-dir", JOURNAL, "--callers"])
        .arg(Path::new(RUN).join("callers"))
        // Any period: nothing here leaves a restore unfinished.
        .args(["--recovery-retry-secs", "30"])
        .spawn()
        .unwrap();
    for _ in 0..100 {
        if socket().exists() {
            return Running(child);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
    panic!("the helper never listened");
}

fn this_binary_may_call() -> String {
    let exe = std::fs::read_link("/proc/self/exe").unwrap();
    format!("linux_user=0\nlinux_agent_path={}\n", exe.display())
}

#[test]
#[ignore]
fn the_installed_agent_drives_the_service_end_to_end() {
    setup();
    let before = snapshot();
    let _helper = start_helper(&this_binary_may_call());
    assert_eq!(
        status(&socket(), WAIT),
        HelperStatus::Ready {
            hold_left_secs: None
        }
    );

    let apply = plan(OnAgentGone::Hold);
    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let up = client
        .apply(&apply.plan, apply.carriers.clone(), Duration::from_secs(30))
        .unwrap();
    assert_eq!(up.device, "citvpn0");
    let second = HelperClient::connect(&socket(), WAIT);
    assert!(
        matches!(second, Err(HelperError::Refused(Refusal::Busy))),
        "{second:?}"
    );
    assert_eq!(canary(), (0, 1), "up");

    drop(client);
    drop(up);
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(canary(), (0, 1), "the agent went: the kill switch holds");
    let greeting = status(&socket(), WAIT);
    assert!(
        matches!(
            greeting,
            HelperStatus::Ready {
                hold_left_secs: Some(1..=30)
            }
        ),
        "the greeting says it holds: {greeting:?}"
    );
    assert_eq!(
        canary(),
        (0, 1),
        "a status probe does not end or restart the hold"
    );
    HelperClient::stop_any_version(&socket(), WAIT).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(
        snapshot(),
        before,
        "stopped without a greeting: the hold is off"
    );

    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let up = client
        .apply(&apply.plan, apply.carriers.clone(), Duration::from_secs(30))
        .unwrap();
    client.stop().unwrap();
    drop(up);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(snapshot(), before, "stopped: the machine is as it was");
    teardown();
}

/// A Plan that restores when its agent goes: asked to hold first, it blocks; without a word, it
/// lets traffic out.
#[test]
#[ignore]
fn an_agent_that_asks_first_leaves_a_block_behind_and_one_that_just_goes_does_not() {
    setup();
    let before = snapshot();
    let _helper = start_helper(&this_binary_may_call());
    let apply = plan(OnAgentGone::Restore);
    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let up = |client: &mut HelperClient| {
        let hold = Duration::from_secs(30);
        client.apply(&apply.plan, apply.carriers.clone(), hold)
    };
    let device = up(&mut client).unwrap();
    assert_eq!(client.hold().unwrap(), Duration::from_secs(30));
    drop((client, device));
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(canary(), (0, 1), "asked first: it blocks");
    HelperClient::stop_any_version(&socket(), WAIT).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(snapshot(), before, "turned off");

    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let device = up(&mut client).unwrap();
    assert_eq!(canary(), (0, 1), "up");
    drop((client, device));
    std::thread::sleep(Duration::from_millis(500));
    assert!(canary().0 > 0, "gone without a word: let out");
    assert_eq!(snapshot(), before);
    teardown();
}

/// The negative control of the caller check (13.8): a program the callers file does not name is
/// closed without a byte, however well it greets.
#[test]
#[ignore]
fn a_program_the_install_did_not_name_gets_no_answer() {
    setup();
    let _helper = start_helper("linux_user=0\nlinux_agent_path=/usr/bin/citadel-agent\n");
    let mut sock = UnixStream::connect(socket()).unwrap();
    sock.set_read_timeout(Some(WAIT)).unwrap();
    let _ = sock.write_all(&encode(&Request::Hello {
        protocol: HELPER_PROTOCOL,
    }));
    let mut buf = [0u8; 16];
    assert_eq!(
        sock.read(&mut buf).unwrap_or(0),
        0,
        "closed without an answer"
    );
    assert_eq!(status(&socket(), WAIT), HelperStatus::Missing);
    teardown();
}
