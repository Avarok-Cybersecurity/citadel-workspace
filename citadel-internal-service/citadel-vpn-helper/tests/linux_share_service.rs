//! The helper's binary as its service runs it, lending the line to the installed agent through the
//! agent's own client crate: beside its tunnel, and gone with the connection however that ends.
#![cfg(target_os = "linux")]

mod common;

use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::{agent_group, can_share, CannotShare, HelperClient, Shared};

use common::agent::*;
use common::borrower::{file, reaches, BORROWER};
use common::lend::{asked, state, world, OUTSIDE};
use common::service::*;
use common::*;

/// An agent, or another program, that a test talks to.
#[test]
#[ignore]
fn child() {
    let Ok(role) = std::env::var("CVH_ROLE") else {
        return;
    };
    agent_group::put_down().unwrap();
    if role == "can" {
        println!("CVH {:?}", can_share(&socket(), WAIT));
        return;
    }
    let _exit = Shared::on(&socket(), WAIT, asked()).unwrap();
    println!("CVH SHARED");
    let _ = std::io::Read::read(&mut std::io::stdin(), &mut [0u8; 1]);
}

/// The state is `before`'s again, within two seconds.
fn is_back(before: &str) {
    for _ in 0..20 {
        if state() == before {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(state(), before);
}

#[test]
#[ignore]
fn the_installed_agent_lends_the_line_beside_its_tunnel_until_it_lets_go() {
    if !is_the_agent("the_installed_agent_lends_the_line_beside_its_tunnel_until_it_lets_go") {
        return;
    }
    let _echo = world();
    let before = state();
    let _helper = Helper::start(&callers(0));
    assert_eq!(can_share(&socket(), WAIT), Ok(()));
    let (mut shared, device) = Shared::on(&socket(), WAIT, asked()).unwrap();
    let mut device = file(device);
    assert!(reaches(&mut device, BORROWER, OUTSIDE));
    assert_eq!(can_share(&socket(), WAIT), Err(CannotShare::AlreadyShared));

    let apply = plan(OnAgentGone::Hold);
    let mut client = HelperClient::connect(&socket(), WAIT).unwrap();
    let up = client.apply(7, &apply.plan, apply.carriers.clone());
    let up = up.unwrap();
    // Longer than the helper lets pass between two looks at the machine.
    std::thread::sleep(Duration::from_secs(5));
    assert_eq!(shared.ended(), None);
    assert!(reaches(&mut device, BORROWER, OUTSIDE), "beside the tunnel");
    assert_eq!(canary(), (0, 1), "the machine's own goes by the tunnel");
    shared.networks(vec![lend::net(OUTSIDE, 32)]).unwrap();
    assert!(
        !reaches(&mut device, BORROWER, OUTSIDE),
        "it is the lender's own"
    );

    drop((shared, device));
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(can_share(&socket(), WAIT), Ok(()), "the exit is gone");
    assert_eq!(canary(), (0, 1), "the tunnel is not");
    client.stop().unwrap();
    drop(up);
    is_back(&before);

    let (shared, device) = Shared::on(&socket(), WAIT, asked()).unwrap();
    shared.off().unwrap();
    drop(device);
    assert_eq!(state(), before, "taken down when it says so");
    teardown();
}

#[test]
#[ignore]
fn an_agent_that_is_killed_or_a_helper_that_is_leaves_no_exit() {
    install();
    let _echo = world();
    let before = state();
    let helper = Helper::start(&callers(USER));
    let agent = || {
        let mut c = driven(&format!("exec {}", words(USER, AGENT, "lend")));
        assert_eq!(c.line(), "SHARED");
        assert_ne!(state(), before);
        c
    };
    // Dropped, it is killed.
    drop(agent());
    is_back(&before);

    let mut c = agent();
    drop(helper);
    assert_ne!(state(), before, "a killed helper cleans nothing up");
    let _helper = Helper::start(&callers(USER));
    is_back(&before);
    c.say("end");
    c.wait();
    teardown();
}

/// Another program of the same person, and the agent of a person nobody allowed.
#[test]
#[ignore]
fn nobody_else_is_lent_the_line() {
    install();
    let _echo = world();
    let _helper = Helper::start(&callers(USER));
    assert_eq!(said(&words(USER, AGENT, "can")), ["Ok(())"], "the control");
    for (user, program, why) in [
        (USER, PLAIN, "Err(NotInstalledThisWay)"),
        (OTHER_USER, AGENT, "Err(NotAllowed)"),
    ] {
        assert_eq!(said(&words(user, program, "can")), [why]);
    }
    teardown();
}
