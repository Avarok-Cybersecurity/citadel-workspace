//! An ack says only that the device's own messages were delivered. Its deposit wakes nobody: what
//! may be pushed is a direct message or an invitation (server/proto.rs `Conversation`), and an
//! ack is neither. Held all the same, so the device's outbox empties when it is next online.
//!
//! Seen end to end (an_invitation_wakes_a_sleeping_member_once, citadel-workspace runs 49470577571
//! and 49704181162): the member's agent signed out while the sender's messenger acked his last
//! deposit, and that ack, stored for his offline device, pushed his phone a second time.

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

// Control: let an ack wake in wire.rs `Kind::wakes_its_device` -> the ack is told too.
#[test]
fn an_ack_is_stored_for_an_offline_device_and_wakes_nobody() {
    let mut s = Server::new(ROOMY);
    deposit(&mut s, Kind::Data, 1);
    deposit(&mut s, Kind::Ack, 2);
    assert_eq!(s.service.store.len(dev(2)), 2, "both are held");
    let told: Vec<_> = s
        .told()
        .into_iter()
        .filter(|t| matches!(t, Told::Deposited(..)))
        .collect();
    assert_eq!(told.len(), 1, "only the message woke the device: {told:?}");
}
