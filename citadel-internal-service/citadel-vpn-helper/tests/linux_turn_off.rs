//! A blocked machine whose agent is of no help (06 §6.5): killed, stopped in its tracks, or
//! connected and silent. A person can turn the block off, and it ends by itself with the helper
//! alone. Root, in the namespaces of `common`; the CI job runs it.
#![cfg(target_os = "linux")]

mod common;

use std::time::{Duration, Instant};

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Workspace, ALIVE_EVERY_SECS, SILENT_AFTER_SECS};
use citadel_vpn_helper_client::{agent_group, status, HelperClient, HelperStatus, Stuck};

use common::agent::*;
use common::child::ChildProc;
use common::service::*;
use common::*;

/// Between two looks of the helper at the clock, and what a loaded machine adds.
const LOOK: Duration = Duration::from_secs(6);

/// The agent. `block <limit>` blocks and says nothing more; `alive <limit>` goes on saying it is
/// there; `tunnel <limit>` leaves its tunnel up; `off` is the person's command;
/// `status` asks how the helper is.
#[test]
#[ignore]
fn child() {
    let Ok(role) = std::env::var("CVH_ROLE") else {
        return;
    };
    agent_group::put_down().unwrap();
    if role == "off" {
        let off = HelperClient::stop_any_version(&socket(), WAIT);
        println!("CVH {}", if off.is_ok() { "off" } else { "refused" });
        return;
    }
    if role == "status" {
        println!("CVH {:?}", status(&socket(), WAIT));
        return;
    }
    let (what, limit) = role.split_once(' ').unwrap();
    let limit = Duration::from_secs(limit.parse().unwrap());
    let apply = plan(OnAgentGone::Hold);
    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let device = client.apply(7, &apply.plan, apply.carriers, limit).unwrap();
    let _kept = match what {
        "tunnel" => Some(device),
        _ => {
            drop(device);
            client.hold(Workspace::There).unwrap();
            None
        }
    };
    println!("CVH ready");
    loop {
        std::thread::sleep(Duration::from_secs(ALIVE_EVERY_SECS.into()));
        if what == "alive" {
            client.alive(Workspace::There).unwrap();
        }
    }
}

/// The agent in `role`, once it is there: its process number is the agent's own.
fn agent(role: &str) -> ChildProc {
    let mut agent = driven(&format!("exec {}", words(USER, AGENT, role)));
    assert_eq!(agent.line(), "ready");
    agent
}

fn signal(agent: &ChildProc, signal: &str) {
    sh(&format!("kill -{signal} {}", agent.id()));
}

fn blocked() -> bool {
    canary().0 == 0
}

#[test]
#[ignore]
fn a_person_turns_it_off_when_the_agent_was_killed_or_does_not_answer() {
    install();
    setup();
    let before = snapshot();
    // Both may use the VPN; only one of them turned it on.
    let helper = Helper::start(&format!("{}linux_user={OTHER_USER}\n", callers(USER)));
    for role in ["block 300", "tunnel 300"] {
        for how in ["KILL", "STOP"] {
            let agent = agent(role);
            signal(&agent, how);
            std::thread::sleep(Duration::from_millis(500));
            assert!(blocked(), "{role}, {how}");
            // The controls: another person who may use the VPN, and another program.
            assert_eq!(said(&words(OTHER_USER, AGENT, "off")), ["refused"]);
            assert_eq!(said(&words(USER, PLAIN, "off")), ["refused"]);
            assert!(blocked(), "{role}, {how}: refused");
            assert_eq!(said(&words(USER, AGENT, "off")), ["off"], "{role}, {how}");
            // The device goes with its last descriptor, which a stopped agent still has.
            drop(agent);
            std::thread::sleep(Duration::from_millis(300));
            assert_eq!(snapshot(), before, "{role}, {how}");
            let back = said(&words(USER, AGENT, "status")).join(" ");
            assert!(back.contains("TurnedOff"), "{role}, {how}: {back}");
        }
    }
    let by = format!("user {USER}");
    let log = helper.log();
    let said = log.lines().filter(|l| l.contains("turned off by"));
    assert_eq!(said.filter(|l| l.contains(&by)).count(), 4, "{log}");
    drop(helper);
    teardown();
}

#[test]
#[ignore]
fn the_block_of_a_killed_agent_ends_at_its_limit_with_the_helper_alone() {
    install();
    setup();
    let before = snapshot();
    let _helper = Helper::start(&callers(USER));
    let limit = Duration::from_secs(12);
    let agent = agent("block 12");
    signal(&agent, "KILL");
    let went = Instant::now();
    drop(agent);
    std::thread::sleep(limit / 2);
    assert!(blocked(), "{:?} after it went", went.elapsed());
    std::thread::sleep((limit + LOOK).saturating_sub(went.elapsed()));
    assert!(!blocked());
    assert_eq!(snapshot(), before);
    // The agent is back: it hears that nothing blocks any more, and why.
    let back = said(&words(USER, AGENT, "status")).join(" ");
    for part in ["hold_left_secs: None", "tunnel: 7", "AgentGone"] {
        assert!(back.contains(part), "{part}: {back}");
    }
    teardown();
}

/// The limit is shorter than the silence that starts it, so it ends as soon as the agent counts as
/// silent: seconds instead of the ten minutes.
#[test]
#[ignore]
fn what_a_stopped_agent_left_ends_and_that_of_one_that_is_there_does_not() {
    install();
    setup();
    let before = snapshot();
    let _helper = Helper::start(&callers(USER));
    let silent = Duration::from_secs(SILENT_AFTER_SECS.into());
    for role in ["block 5", "tunnel 5"] {
        let stopped = agent(role);
        signal(&stopped, "STOP");
        std::thread::sleep(silent - LOOK - LOOK);
        assert!(blocked(), "{role}: not silent for long enough");
        std::thread::sleep(LOOK * 3);
        assert!(!blocked(), "{role}");
        // The device goes with its last descriptor, which a stopped agent still has.
        drop(stopped);
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(snapshot(), before, "{role}");
    }

    let there = agent("alive 5");
    std::thread::sleep(silent + LOOK);
    assert!(blocked(), "its agent is there");
    drop(there);
    teardown();
}

/// The helper finds a saved state it cannot read, over rules that block.
#[test]
#[ignore]
fn a_block_whose_saved_state_cannot_be_read_stays_and_a_person_turns_it_off() {
    install();
    setup();
    let before = snapshot();
    let journal = std::path::Path::new(JOURNAL).join("journal");
    let restarted_over_nonsense = |helper: Helper| {
        drop(helper);
        std::fs::write(&journal, "not a journal").unwrap();
        let helper = Helper::start(&callers(USER));
        let unread = format!("{:?}", HelperStatus::RecoveryFailed { at: Stuck::Journal });
        assert_eq!(said(&words(USER, AGENT, "status")), [unread]);
        helper
    };
    let helper = Helper::start(&callers(USER));
    let agent = agent("block 300");
    signal(&agent, "KILL");
    drop(agent);
    std::thread::sleep(Duration::from_millis(500));
    let helper = restarted_over_nonsense(helper);
    assert!(blocked());
    assert_eq!(said(&words(USER, AGENT, "off")), ["off"]);
    assert_eq!(snapshot(), before);
    let _helper = restarted_over_nonsense(helper);
    let by_hand = stop_by_hand();
    assert!(by_hand.status.success(), "{by_hand:?}");
    assert!(!journal.exists());
    teardown();
}
