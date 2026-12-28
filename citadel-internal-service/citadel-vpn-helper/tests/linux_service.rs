//! The helper binary as the service runs it, driven through the agent's client (06 §6.1): the
//! caller check, the greeting, a Plan applied and the device received, the kill switch when the
//! agent's connection drops, a stop. Root, in the namespaces of `common`; the CI job runs it.
#![cfg(target_os = "linux")]

mod common;

use std::io::{Read, Write};
use std::os::unix::net::UnixStream;
use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::fdpass::read_frame;
use citadel_vpn_helper_client::wire::{
    decode, encode, Refusal, Request, Response, Workspace, HELPER_PROTOCOL,
};
use citadel_vpn_helper_client::{status, HelperClient, HelperError, HelperStatus};

use common::agent::*;
use common::service::*;
use common::*;

#[test]
#[ignore]
fn the_installed_agent_drives_the_service_end_to_end() {
    if !is_the_agent("the_installed_agent_drives_the_service_end_to_end") {
        return;
    }
    setup();
    let before = snapshot();
    let _helper = Helper::start(&callers(0));
    assert_eq!(
        status(&socket(), WAIT),
        HelperStatus::Ready {
            hold_left_secs: None,
            ended: None,
        }
    );

    let apply = plan(OnAgentGone::Hold);
    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let up = client
        .apply(
            7,
            &apply.plan,
            apply.carriers.clone(),
            Duration::from_secs(30),
        )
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
                hold_left_secs: Some(1..=30),
                ..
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
        .apply(
            7,
            &apply.plan,
            apply.carriers.clone(),
            Duration::from_secs(30),
        )
        .unwrap();
    client.stop().unwrap();
    drop(up);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(snapshot(), before, "stopped: the machine is as it was");
    teardown();
}

/// A Plan that restores when its agent goes: asked to block, it blocks past its limit while the
/// agent is there; once the agent goes, with a block or a tunnel, it lets traffic out.
#[test]
#[ignore]
fn a_block_lasts_as_long_as_its_agent_and_then_its_setting_decides() {
    if !is_the_agent("a_block_lasts_as_long_as_its_agent_and_then_its_setting_decides") {
        return;
    }
    setup();
    let before = snapshot();
    let _helper = Helper::start(&callers(0));
    let apply = plan(OnAgentGone::Restore);
    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let limit = Duration::from_secs(3);
    let up =
        |client: &mut HelperClient| client.apply(7, &apply.plan, apply.carriers.clone(), limit);
    let device = up(&mut client).unwrap();
    assert_eq!(client.hold(Workspace::There).unwrap(), None);
    drop(device);
    std::thread::sleep(limit * 3);
    assert_eq!(canary(), (0, 1), "the agent is there: it blocks");
    let device = up(&mut client).unwrap();
    assert_eq!(canary(), (0, 1), "up");
    drop((client, device));
    std::thread::sleep(Duration::from_millis(500));
    assert!(canary().0 > 0, "gone without a word: let out");
    assert_eq!(snapshot(), before);
    teardown();
}

/// An administrator's stop needs nothing of whoever is connected, and is not a kept promise to
/// stop later.
#[test]
#[ignore]
fn an_administrator_turns_it_off_while_an_agent_is_connected() {
    if !is_the_agent("an_administrator_turns_it_off_while_an_agent_is_connected") {
        return;
    }
    setup();
    let before = snapshot();
    let _helper = Helper::start(&callers(0));
    let apply = plan(OnAgentGone::Hold);
    let limit = Duration::from_secs(30);
    let up = || {
        let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
        let device = client.apply(7, &apply.plan, apply.carriers.clone(), limit);
        (client, device.unwrap())
    };
    let (_client, device) = up();
    let told = stop_by_hand();
    assert!(told.status.success(), "{told:?}");
    drop(device);
    assert_eq!(snapshot(), before);
    let again = up();
    std::thread::sleep(Duration::from_secs(5));
    assert_eq!(canary(), (0, 1), "the next tunnel stays up");
    drop(again);
    assert!(stop_by_hand().status.success(), "a hold ends too");
    assert_eq!(snapshot(), before);
    teardown();
}

/// The negative control of the caller check (13.8): a program the callers file does not name is
/// told that and closed, however well it greets.
#[test]
#[ignore]
fn a_program_the_install_did_not_name_is_told_so_and_no_more() {
    setup();
    let _helper = Helper::start(
        "linux_user=0\nlinux_agent_path=/usr/bin/citadel-agent\nlinux_agent_group=citadel-vpn-agent\n",
    );
    let mut sock = UnixStream::connect(socket()).unwrap();
    sock.set_read_timeout(Some(WAIT)).unwrap();
    let _ = sock.write_all(&encode(&Request::Hello {
        protocol: HELPER_PROTOCOL,
    }));
    let (body, fds) = read_frame(&sock).unwrap();
    let told: Response = decode(&body).unwrap();
    assert_eq!(told, Response::Refused(Refusal::NotTheAgent));
    assert!(fds.is_empty());
    let mut buf = [0u8; 16];
    assert_eq!(sock.read(&mut buf).unwrap_or(0), 0, "then closed");
    assert_eq!(status(&socket(), WAIT), HelperStatus::NotTheAgent);
    teardown();
}
