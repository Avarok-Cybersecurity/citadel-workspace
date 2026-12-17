//! A tombstone takes the place of a message that expired unread. Its deposit wakes nobody: the
//! message it replaces woke the device once, and a push for a tombstone would be a reminder
//! about nothing (the owner's rule: one wake per batch, no retries).

mod server;

use citadel_multipath::server::{Answer, Conversation, Op, ServerFrame};
use citadel_multipath::wire::Kind;
use server::{dev, env, Server, Told, ROOMY};

fn deposit(s: &mut Server, kind: Kind, n: u8) {
    let mut sealed = env(dev(1), dev(2), n, None, 8);
    sealed.header.kind = kind;
    let op = Op::Deposit {
        to: dev(2),
        env: sealed,
        ttl: None,
        conversation: Conversation::Direct,
    };
    match s.call(dev(1), op) {
        ServerFrame::Reply {
            answer: Ok(Answer::Deposited(_)),
            ..
        } => {}
        other => panic!("not deposited: {other:?}"),
    }
}

// Control: let a tombstone wake in wire.rs `Kind::wakes_its_device` -> the tombstone is told too.
#[test]
fn a_tombstone_is_stored_for_an_offline_device_and_wakes_nobody() {
    let mut s = Server::new(ROOMY);
    deposit(&mut s, Kind::Data, 1);
    deposit(&mut s, Kind::Expired, 2);
    assert_eq!(s.service.store.len(dev(2)), 2, "both are held");
    let told: Vec<_> = s
        .told()
        .into_iter()
        .filter(|t| matches!(t, Told::Deposited(..)))
        .collect();
    assert_eq!(told.len(), 1, "only the message woke the device: {told:?}");
}
