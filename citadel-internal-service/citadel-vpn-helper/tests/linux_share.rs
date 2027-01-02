//! This computer's line, lent: a real device, table, routes and switches in network namespaces, as
//! root, alone and beside the machine's own full tunnel. What the borrower reaches, and what is
//! left of it.
#![cfg(target_os = "linux")]

mod common;

use citadel_vpn::OnAgentGone;

use common::borrower::PORT;
use common::child::spawn;
use common::lend::*;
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
fn a_borrower_reaches_the_internet_and_nothing_of_the_lender_also_beside_a_full_tunnel() {
    let _echo = world();
    let before = state();
    let mut c = spawn("lend", OnAgentGone::Hold);
    assert_eq!(c.line(), "READY");
    assert_eq!(ask(&mut c, "share"), "SHARED");
    for tunnel in ["", "use", "unuse"] {
        if !tunnel.is_empty() {
            c.say(tunnel);
            let _ = c.line();
        }
        assert!(reach(&mut c, OUTSIDE), "after {tunnel:?}");
        let tcp = |c: &mut _, to, port| ask(c, &format!("open {to} {port}"));
        assert_eq!(tcp(&mut c, OUTSIDE, PORT), "true", "{tunnel:?}");
        assert_eq!(tcp(&mut c, OUTSIDE, 25), "false", "mail {tunnel:?}");
        assert_eq!(tcp(&mut c, "10.200.0.1", PORT), "false", "{tunnel:?}");
        // The LAN, the router outside, metadata, a carrier's range, the lender on both its
        // addresses, another borrower.
        for closed in [
            "10.200.0.1",
            "203.0.113.7",
            "169.254.169.254",
            "100.64.0.9",
            "10.200.0.2",
            "10.91.7.1",
            "10.91.7.3",
        ] {
            assert!(!reach(&mut c, closed), "{closed} {tunnel:?}");
        }
        let spoofed = format!("reach 10.200.0.2 {OUTSIDE}");
        assert_eq!(ask(&mut c, &spoofed), "false", "another source {tunnel:?}");
        let (leak, carrier) = canary();
        match tunnel {
            "use" => assert_eq!((leak, carrier), (0, 1), "the machine's own stays blocked"),
            _ => assert!(
                leak > 0,
                "the watch sees the machine's own without its tunnel"
            ),
        }
        assert_eq!(ask(&mut c, "tick"), "None");
    }
    // The exit goes while the tunnel stays.
    assert_eq!(ask(&mut c, "use"), "USED");
    assert_eq!(ask(&mut c, "unshare"), "UNSHARED true");
    assert_eq!(canary(), (0, 1), "the block outlives the exit");
    assert_eq!(ask(&mut c, "unuse"), "UNUSED");
    assert_eq!(state(), before);
    drop(c);
    teardown();
}

#[test]
#[ignore]
fn a_network_joined_later_is_closed_too_and_a_killed_helper_leaves_nothing() {
    let _echo = world();
    let before = state();
    let mut c = spawn("lend", OnAgentGone::Hold);
    assert_eq!(c.line(), "READY");
    assert_eq!(ask(&mut c, "share"), "SHARED");
    assert_eq!(ask(&mut c, "use"), "USED");
    sh(&format!(
        "ip netns exec {CLIENT} ip route add 198.51.100.0/24 dev vc"
    ));
    assert_eq!(ask(&mut c, "tick"), "None");
    assert!(
        !reach(&mut c, OUTSIDE),
        "a public network directly attached"
    );
    sh(&format!(
        "ip netns exec {CLIENT} ip route del 198.51.100.0/24 dev vc"
    ));
    drop(c);
    let mut r = spawn("recover", OnAgentGone::Hold);
    assert_eq!(r.line(), "CLEAN");
    r.wait();
    assert_eq!(
        canary(),
        (0, 1),
        "the machine's own block outlives the exit"
    );
    let mut r = spawn("off", OnAgentGone::Hold);
    assert_eq!(r.line(), "CLEAN");
    r.wait();
    assert_eq!(state(), before);
    teardown();
}
