//! A build without VPN neither tells nor reads a volunteer's word on VPN relay: a word received
//! is ignored, and nothing follows from it.

use super::node_fixtures::*;
use super::*;

/// The book a word would be kept in is not compiled in this build; what this proves is that the
/// message is still taken (its shape is vocabulary both builds share) and yields nothing.
#[test]
fn a_word_received_without_vpn_is_ignored() {
    let mut w = world();
    let dir = w.dirs[&A].clone();
    let node = w.nodes.get_mut(&A).unwrap();
    let step = node.on_message(&dir, B, VolunteerControl::VpnRelay { on: true }, 0, MS(0));
    assert!(step.out.is_empty() && step.events.is_empty(), "{step:?}");
}
