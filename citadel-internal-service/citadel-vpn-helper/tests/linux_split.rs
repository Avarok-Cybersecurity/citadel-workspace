//! A tunnel for chosen networks on a real Linux machine, as root, in network namespaces (06
//! §6.5): the agent killed, the helper killed and restarted, the hold's end. Run by the
//! `vpn-helper` CI job.
#![cfg(target_os = "linux")]

mod common;

use common::child::spawn;
use common::lan::arrives;
use common::*;

/// The helper's side. Without CVH_ROLE it does nothing.
#[test]
#[ignore]
fn child() {
    if let Ok(role) = std::env::var("CVH_ROLE") {
        split::drive(&role, JOURNAL);
    }
}

#[test]
#[ignore]
fn chosen_networks_wait_for_the_tunnel_and_the_rest_is_untouched() {
    setup();
    let before = snapshot();
    split::chosen_networks_never_leave_outside(|to| arrives(to, 9999), spawn);
    assert_eq!(snapshot(), before);
    teardown();
}
