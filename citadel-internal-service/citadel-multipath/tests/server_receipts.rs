//! Expiry tells the sender (part 3.3): an envelope that expires unread leaves
//! an `Expired` receipt in its sender device's own mailbox, taken and acked
//! like any item, admitted past the quota, and gone when it expires itself.

mod server;

use citadel_multipath::path::{Batch, Held};
use citadel_multipath::server::{Answer, Conversation, Expired, Op, Quota, ServerFrame};
use citadel_multipath::{Cursor, DeviceId, MessageId, Ttl};
use server::{dev, env, Server, MAX_TTL_MS, ROOMY};

fn ok(frame: ServerFrame) -> Answer {
    match frame {
        ServerFrame::Reply { answer: Ok(a), .. } => a,
        other => panic!("{other:?}"),
    }
}

fn deposit(s: &mut Server, from: DeviceId, to: DeviceId, n: u8, ttl: Option<Ttl>) {
    let env = env(from, to, n, ttl, 8);
    let op = Op::Deposit {
        to,
        env,
        ttl,
        conversation: Conversation::Direct,
    };
    ok(s.call(from, op));
}

fn take(s: &mut Server, device: DeviceId) -> Batch {
    match ok(s.call(
        device,
        Op::Take {
            after: Cursor(0),
            max: 10,
        },
    )) {
        Answer::Taken(batch) => batch,
        other => panic!("{other:?}"),
    }
}

fn receipt(n: u8) -> Held {
    Held::Expired(Expired {
        id: MessageId([n; 16]),
        from_device: dev(1),
        to_device: dev(2),
    })
}

#[test]
fn an_expired_deposit_leaves_a_receipt_in_its_senders_mailbox() {
    let mut s = Server::new(ROOMY);
    deposit(&mut s, dev(1), dev(2), 1, Some(Ttl(10)));
    s.service.clock.advance(10);
    assert!(
        take(&mut s, dev(2)).0.is_empty(),
        "never taken by its recipient"
    );
    assert_eq!(take(&mut s, dev(1)).0, [(Cursor(1), receipt(1))]);
    assert_eq!(
        take(&mut s, dev(1)).0.len(),
        1,
        "a take never deletes a receipt either"
    );
    ok(s.call(dev(1), Op::Ack { up_to: Cursor(1) }));
    assert!(take(&mut s, dev(1)).0.is_empty(), "the ack deletes it");
}

#[test]
fn a_receipt_is_held_past_the_quota_and_expires_without_a_receipt_of_its_own() {
    let mut s = Server::new(Quota {
        device_items: 1,
        ..ROOMY
    });
    deposit(&mut s, dev(3), dev(1), 9, None);
    deposit(&mut s, dev(1), dev(2), 1, Some(Ttl(10)));
    s.service.clock.advance(10);
    take(&mut s, dev(2));
    let held: Vec<Held> = take(&mut s, dev(1)).0.into_iter().map(|(_, h)| h).collect();
    assert_eq!(held.len(), 2, "the full box still holds its receipt");
    assert_eq!(held[1], receipt(1));
    s.service.clock.advance(MAX_TTL_MS);
    take(&mut s, dev(2));
    assert!(take(&mut s, dev(1)).0.is_empty(), "both expired");
    assert!(
        take(&mut s, dev(2)).0.is_empty(),
        "the receipt left nothing behind"
    );
}
