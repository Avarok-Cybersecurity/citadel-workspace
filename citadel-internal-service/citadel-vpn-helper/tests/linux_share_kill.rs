//! The helper of a lent line killed at every change it makes, and at every write of its file.
#![cfg(target_os = "linux")]

mod common;

use citadel_vpn::OnAgentGone;

use common::child::spawn;
use common::lend::{state, world};
use common::*;

#[test]
#[ignore]
fn child() {
    if let Ok(role) = std::env::var("CVH_ROLE") {
        lend::child(&role);
    }
}

#[test]
#[ignore]
fn killed_between_every_pair_of_steps_the_next_helper_leaves_nothing_of_an_exit() {
    let _echo = world();
    let before = state();
    let (mut points, mut left_something) = (0, 0);
    for k in 0.. {
        let mut c = spawn(&format!("kill:{k}"), OnAgentGone::Hold);
        let done = c.line() == "DONE";
        c.wait();
        left_something += usize::from(state() != before);
        let mut r = spawn("recover", OnAgentGone::Hold);
        assert_eq!(r.line(), "CLEAN");
        r.wait();
        assert_eq!(state(), before, "killed at change {k}");
        points += 1;
        if done {
            break;
        }
    }
    teardown();
    assert!(points > 15, "only {points} kill points");
    assert!(
        left_something > 5,
        "the kills left {left_something} times something"
    );
}
