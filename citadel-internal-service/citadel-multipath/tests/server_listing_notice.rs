//! A session that fetched an account's listing is told when that listing changes, and no one
//! else is: the notice names only the account, and the session reads the listing again.

mod server;

use citadel_multipath::server::{
    is_server_frame, tell_watchers, ListingChanged, Op, LISTING_NOTICE_TAG,
};
use server::{dev, own_key, Server, ROOMY};

fn noticed(s: &Server, cid: u64) -> Vec<ListingChanged> {
    let noticed = s.service.router.noticed.borrow();
    noticed.get(&dev(cid)).cloned().unwrap_or_default()
}

fn changed(cid: u64) -> ListingChanged {
    ListingChanged { cid: dev(cid).cid }
}

fn fetch(s: &mut Server, by: u64, of: u64) {
    s.call(dev(by), Op::Devices { cid: dev(of).cid });
}

fn publish(s: &mut Server, cid: u64) {
    s.call(
        dev(cid),
        Op::Publish {
            key: own_key(dev(cid)),
        },
    );
}

/// Control: drop `tell_watchers` from `Op::Publish` in `Service::answer`, or the `watch` call
/// from `Op::Devices` → device 1 is never told.
#[test]
fn a_device_that_publishes_its_key_is_announced_to_who_fetched_its_listing() {
    let mut s = Server::new(ROOMY);
    for cid in [1, 2, 3] {
        s.online(dev(cid), true);
    }
    fetch(&mut s, 1, 2);
    publish(&mut s, 2);
    assert_eq!(noticed(&s, 1), vec![changed(2)]);
    assert!(noticed(&s, 3).is_empty(), "3 never fetched 2's listing");
    assert!(noticed(&s, 2).is_empty(), "2 never fetched its own listing");
}

/// Control: in the test router, keep a session's watches past its end → device 1 is told.
#[test]
fn a_session_that_ended_is_not_told() {
    let mut s = Server::new(ROOMY);
    s.online(dev(1), true);
    s.online(dev(2), true);
    fetch(&mut s, 1, 2);
    s.online(dev(1), false);
    s.online(dev(1), true);
    publish(&mut s, 2);
    assert!(
        noticed(&s, 1).is_empty(),
        "its new session fetched nothing yet"
    );
}

#[test]
fn a_revocation_is_told_the_same_way() {
    let mut s = Server::new(ROOMY);
    s.online(dev(1), true);
    s.online(dev(3), true);
    fetch(&mut s, 1, 3);
    fetch(&mut s, 3, 3);
    tell_watchers(&s.service.router, dev(3).cid);
    assert_eq!(noticed(&s, 1), vec![changed(3)]);
    assert_eq!(
        noticed(&s, 3),
        vec![changed(3)],
        "the account's own devices too"
    );
}

/// An agent that predates the notice must not read it as a server operation: that would fail
/// the operation it is waiting on.
#[test]
fn a_notice_is_not_a_server_frame_and_round_trips() {
    let frame = changed(7).encode();
    assert_eq!(frame[0], LISTING_NOTICE_TAG);
    assert!(!is_server_frame(&frame));
    assert_eq!(ListingChanged::decode(&frame), Some(Ok(changed(7))));
    assert_eq!(ListingChanged::decode(b"{}"), None);
    assert!(matches!(
        ListingChanged::decode(&[LISTING_NOTICE_TAG, 0xFF]),
        Some(Err(_))
    ));
}
