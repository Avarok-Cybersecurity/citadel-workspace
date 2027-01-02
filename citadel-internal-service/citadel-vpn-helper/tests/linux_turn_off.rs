//! A blocked machine whose agent is of no help (06 §6.5): killed, stopped in its tracks, or
//! connected and silent. The block stays, with the helper alone and after that one started again,
//! until a person turns it off. Root, in the namespaces of `common`; the CI job runs it.
#![cfg(target_os = "linux")]

mod common;

use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::{agent_group, status, HelperClient, HelperStatus, Stuck};

use common::agent::*;
use common::child::ChildProc;
use common::service::*;
use common::*;

/// Several of the helper's looks at the clock, and longer than an agent takes to say that it is there.
const A_WHILE: Duration = Duration::from_secs(20);

/// The agent. `block` blocks and says nothing more; `tunnel` leaves its tunnel up; `off` is the
/// person's command; `status` asks how the helper is.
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
    let apply = plan(OnAgentGone::Hold);
    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let device = client.apply(7, &apply.plan, apply.carriers).unwrap();
    let _kept = match role.as_str() {
        "tunnel" => Some(device),
        _ => {
            drop(device);
            client.hold().unwrap();
            None
        }
    };
    println!("CVH ready");
    loop {
        std::thread::park();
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
    for role in ["block", "tunnel"] {
        for how in ["KILL", "STOP"] {
            let agent = agent(role);
            signal(&agent, how);
            std::thread::sleep(Duration::from_millis(500));
            assert!(blocked(), "{role}, {how}");
            // Refused: another person who may use the VPN, and another program.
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

/// Killed, its connection closes; stopped, it stays open and nothing is said on it.
#[test]
#[ignore]
fn a_block_whose_agent_is_of_no_help_stays_until_a_person_turns_it_off() {
    install();
    setup();
    let before = snapshot();
    let mut helper = Helper::start(&callers(USER));
    for role in ["block", "tunnel"] {
        for how in ["KILL", "STOP"] {
            let agent = agent(role);
            signal(&agent, how);
            std::thread::sleep(A_WHILE);
            assert!(blocked(), "{role}, {how}");
            drop((agent, helper));
            assert!(blocked(), "{role}, {how}: the helper went");
            helper = Helper::start(&callers(USER));
            std::thread::sleep(A_WHILE);
            assert!(blocked(), "{role}, {how}: the helper is back");
            let back = said(&words(USER, AGENT, "status")).join(" ");
            for part in ["blocking: true", "ended: None"] {
                assert!(back.contains(part), "{role}, {how}: {part}: {back}");
            }
            assert_eq!(said(&words(USER, AGENT, "off")), ["off"], "{role}, {how}");
            std::thread::sleep(Duration::from_millis(300));
            assert_eq!(snapshot(), before, "{role}, {how}");
        }
    }
    drop(helper);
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
    let agent = agent("block");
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
