//! The mailbox through the server's request path: take-then-ack, the TTL cap,
//! expiry, and the quota (part 3.3).

mod server;

use citadel_multipath::path::Batch;
use citadel_multipath::server::{
    item_bytes, Answer, Conversation, Op, Quota, QuotaKind, Refusal, ServerFrame, StoreError,
};
use citadel_multipath::{Cursor, Ttl};
use server::{dev, env, Server, MAX_TTL_MS, ROOMY};

fn answer(frame: ServerFrame) -> Result<Answer, Refusal> {
    match frame {
        ServerFrame::Reply { answer, .. } => answer,
        other => panic!("{other:?}"),
    }
}

fn deposit(s: &mut Server, n: u8, ttl: Option<Ttl>, len: usize) -> Result<Answer, Refusal> {
    let op = Op::Deposit {
        to: dev(2),
        env: env(dev(1), dev(2), n, ttl, len),
        ttl,
        conversation: Conversation::Direct,
    };
    answer(s.call(dev(1), op))
}

fn take(s: &mut Server, after: u64, max: u32) -> Batch {
    match answer(s.call(
        dev(2),
        Op::Take {
            after: Cursor(after),
            max,
        },
    )) {
        Ok(Answer::Taken(batch)) => batch,
        other => panic!("{other:?}"),
    }
}

fn cursors(batch: &Batch) -> Vec<u64> {
    batch.0.iter().map(|(c, _)| c.0).collect()
}

#[test]
fn take_never_deletes_and_ack_deletes_exactly_what_it_covers() {
    let mut s = Server::new(ROOMY);
    for n in 1..=3 {
        deposit(&mut s, n, None, 8).expect("stored");
    }
    assert_eq!(cursors(&take(&mut s, 0, 10)), [1, 2, 3]);
    assert_eq!(
        cursors(&take(&mut s, 0, 10)),
        [1, 2, 3],
        "a second take sees the same items"
    );
    answer(s.call(dev(2), Op::Ack { up_to: Cursor(2) })).expect("acked");
    assert_eq!(cursors(&take(&mut s, 0, 10)), [3]);
}

#[test]
fn a_cursor_is_never_handed_out_twice_even_after_the_box_is_emptied() {
    let mut s = Server::new(ROOMY);
    deposit(&mut s, 1, None, 8).expect("stored");
    answer(s.call(dev(2), Op::Ack { up_to: Cursor(1) })).expect("acked");
    deposit(&mut s, 2, None, 8).expect("stored");
    assert_eq!(cursors(&take(&mut s, 0, 10)), [2]);
}

#[test]
fn a_repeated_deposit_answers_the_first_and_stores_one_item() {
    let mut s = Server::new(ROOMY);
    let first = deposit(&mut s, 7, None, 8).expect("stored");
    let again = deposit(&mut s, 7, None, 8).expect("idempotent");
    assert_eq!(first, again);
    assert_eq!(s.service.store.len(dev(2)), 1);
}

#[test]
fn a_take_answers_no_more_than_the_servers_cap() {
    let mut s = Server::new(ROOMY);
    for n in 1..=6 {
        deposit(&mut s, n, None, 8).expect("stored");
    }
    assert_eq!(
        cursors(&take(&mut s, 0, 1000)),
        [1, 2, 3, 4],
        "max_take is 4"
    );
}

#[test]
fn the_ttl_is_the_senders_clamped_to_the_cap_and_the_cap_without_one() {
    let mut s = Server::new(ROOMY);
    let expiry = |a: Result<Answer, Refusal>| match a {
        Ok(Answer::Deposited(d)) => d.expires_at.0,
        other => panic!("{other:?}"),
    };
    assert_eq!(expiry(deposit(&mut s, 1, Some(Ttl(10)), 8)), 10);
    assert_eq!(
        expiry(deposit(&mut s, 2, Some(Ttl(MAX_TTL_MS * 5)), 8)),
        MAX_TTL_MS
    );
    assert_eq!(expiry(deposit(&mut s, 3, None, 8)), MAX_TTL_MS);
}

#[test]
fn an_expired_item_is_never_taken_and_names_its_sender() {
    let mut s = Server::new(ROOMY);
    deposit(&mut s, 1, Some(Ttl(10)), 8).expect("stored");
    deposit(&mut s, 2, None, 8).expect("stored");
    s.online(dev(1), true);
    s.service.clock.advance(10);
    assert_eq!(cursors(&take(&mut s, 0, 10)), [2]);
    let forwarded = s.service.router.forwarded.borrow();
    match forwarded.get(&dev(1)).map(Vec::as_slice) {
        Some([ServerFrame::Expired(receipt)]) => {
            assert_eq!(receipt.from_device, dev(1));
            assert_eq!(receipt.to_device, dev(2));
            assert_eq!(receipt.id.0, [1; 16]);
        }
        other => panic!("the live sender is told once: {other:?}"),
    }
}

#[test]
fn an_expired_item_gives_its_room_back() {
    let mut s = Server::new(Quota {
        device_items: 1,
        ..ROOMY
    });
    deposit(&mut s, 1, Some(Ttl(10)), 8).expect("stored");
    assert!(deposit(&mut s, 2, None, 8).is_err(), "full");
    s.service.clock.advance(10);
    deposit(&mut s, 2, None, 8).expect("room again once the first expired");
}

fn refused(which: QuotaKind, cap: u64) -> Result<Answer, Refusal> {
    Err(Refusal::Store(StoreError::OverQuota { which, cap }))
}

#[test]
fn each_quota_refuses_visibly_and_stores_nothing() {
    let one = item_bytes(&env(dev(1), dev(2), 1, None, 8));
    let cases = [
        (
            Quota {
                device_items: 2,
                ..ROOMY
            },
            QuotaKind::DeviceItems,
            2,
        ),
        (
            Quota {
                device_bytes: 2 * one,
                ..ROOMY
            },
            QuotaKind::DeviceBytes,
            2 * one,
        ),
        (
            Quota {
                total_items: 2,
                ..ROOMY
            },
            QuotaKind::TotalItems,
            2,
        ),
        (
            Quota {
                total_bytes: 2 * one,
                ..ROOMY
            },
            QuotaKind::TotalBytes,
            2 * one,
        ),
    ];
    for (quota, which, cap) in cases {
        let mut s = Server::new(quota);
        deposit(&mut s, 1, None, 8).expect("first");
        deposit(&mut s, 2, None, 8).expect("second");
        assert_eq!(
            deposit(&mut s, 3, None, 8),
            refused(which, cap),
            "{which:?}"
        );
        assert_eq!(s.service.store.len(dev(2)), 2, "{which:?}: nothing stored");
    }
}

#[test]
fn the_total_quota_counts_every_device() {
    let mut s = Server::new(Quota {
        total_items: 1,
        ..ROOMY
    });
    deposit(&mut s, 1, None, 8).expect("to device 2");
    let to_three = Op::Deposit {
        to: dev(3),
        env: env(dev(1), dev(3), 2, None, 8),
        ttl: None,
        conversation: Conversation::Direct,
    };
    assert_eq!(
        answer(s.call(dev(1), to_three)),
        refused(QuotaKind::TotalItems, 1)
    );
}

#[test]
fn a_device_that_published_no_key_has_no_mailbox() {
    let mut s = Server::new(ROOMY);
    let op = Op::Deposit {
        to: dev(9),
        env: env(dev(1), dev(9), 1, None, 8),
        ttl: None,
        conversation: Conversation::Direct,
    };
    assert_eq!(
        answer(s.call(dev(1), op)),
        Err(Refusal::Store(StoreError::UnknownDevice(dev(9))))
    );
}
