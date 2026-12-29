//! A volunteer's word on VPN relay, from its telling to each direct peer to what an end reads.

use super::node_fixtures::*;
use super::*;

fn vpn_relaying(on: bool) -> NodeSettings {
    let mut s = settings(true);
    s.volunteer = s.volunteer.with_vpn_relay(on);
    s
}

/// What `volunteer` tells `peer` of its VPN relay at `now`, if anything.
fn told(w: &mut World, volunteer: u64, peer: u64, now: std::time::Duration) -> Option<bool> {
    let dir = w.dirs[&volunteer].clone();
    let node = w.nodes.get_mut(&volunteer).unwrap();
    match node.vpn_role_for(&dir, peer, now)?.msg {
        VolunteerControl::VpnRelay { on } => Some(on),
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_volunteer_tells_each_peer_once_then_again_on_a_change_or_after_the_interval() {
    let mut w = world();
    assert_eq!(told(&mut w, B, A, MS(0)), Some(false), "off is said too");
    assert_eq!(told(&mut w, B, A, MS(1)), None, "said once");
    let dir = w.dirs[&B].clone();
    let _ = w
        .nodes
        .get_mut(&B)
        .unwrap()
        .set_settings(&dir, vpn_relaying(true), MS(2));
    assert_eq!(
        told(&mut w, B, A, MS(3)),
        Some(true),
        "a change is said at once"
    );
    assert_eq!(told(&mut w, B, A, MS(4)), None);
    assert_eq!(told(&mut w, B, A, MS(3) + ADVERT_INTERVAL), Some(true));
}

#[test]
fn only_a_direct_peer_at_the_vpn_tag_is_told() {
    let mut w = world();
    let dir = w.dirs.get_mut(&B).unwrap();
    dir.before_vpn_tag.insert(A);
    dir.direct.remove(&C);
    assert_eq!(
        told(&mut w, B, A, MS(0)),
        None,
        "an older peer is never sent it"
    );
    assert_eq!(
        told(&mut w, B, C, MS(0)),
        None,
        "nor one with no direct leg"
    );
}

#[test]
fn an_end_reads_the_volunteers_last_word_and_off_until_it_has_one() {
    let mut w = world();
    let reads = |w: &World| w.nodes[&A].vpn_relays(B);
    assert!(!reads(&w), "no word reads as off");
    let say = |w: &mut World, on: bool| {
        let msg = VolunteerControl::VpnRelay { on };
        let dir = w.dirs[&A].clone();
        let _ = w
            .nodes
            .get_mut(&A)
            .unwrap()
            .on_message(&dir, B, msg, 0, MS(0));
    };
    say(&mut w, true);
    assert!(reads(&w));
    say(&mut w, false);
    assert!(!reads(&w), "the last word wins");
    w.dirs.get_mut(&A).unwrap().before_vpn_tag.insert(B);
    say(&mut w, true);
    assert!(!reads(&w), "a word from below the tag is not acted on");
}
