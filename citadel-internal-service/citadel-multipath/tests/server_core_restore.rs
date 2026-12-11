//! What a persistent mailbox store relies on: a box rebuilt from what was
//! saved behaves as the box it was, and an ack names what it removed.

mod server;

use citadel_multipath::memory::key_of;
use citadel_multipath::server::{Expiry, MailboxCore};
use citadel_multipath::{Cursor, Instant};
use server::{dev, env, ROOMY};

#[test]
fn a_restored_box_keeps_its_cursor_and_items_and_ack_names_what_it_removed() {
    let mut saved = MailboxCore::new(ROOMY);
    saved.publish(dev(2), key_of(dev(2)));
    for n in 1..=3 {
        saved
            .deposit(dev(2), env(dev(1), dev(2), n, None, 8), Instant(100))
            .unwrap();
    }
    assert_eq!(saved.ack(dev(2), Cursor(1)), vec![Cursor(1)]);
    let held = saved.take(dev(2), Cursor(0), 10).0;

    let mut restored = MailboxCore::new(ROOMY);
    let items = held
        .iter()
        .map(|(c, e)| (*c, e.clone(), Instant(100)))
        .collect();
    restored.restore(dev(2), key_of(dev(2)), saved.last(dev(2)).unwrap(), items);
    assert_eq!(restored.take(dev(2), Cursor(0), 10).0, held);
    let next = restored.deposit(dev(2), env(dev(1), dev(2), 4, None, 8), Instant(100));
    assert_eq!(
        next.unwrap().pointer.cursor,
        Cursor(4),
        "a cursor is never reused"
    );
    let again = restored.deposit(dev(2), env(dev(1), dev(2), 2, None, 8), Instant(100));
    assert_eq!(
        again.unwrap().pointer.cursor,
        Cursor(2),
        "idempotent across a restore"
    );
    assert_eq!(
        restored.ack(dev(2), Cursor(9)),
        vec![Cursor(2), Cursor(3), Cursor(4)]
    );
    let nothing = restored.expire(Instant(1_000), Instant(9_000));
    assert_eq!(
        nothing,
        Expiry::default(),
        "an ack leaves nothing to expire"
    );
}

#[test]
fn an_emptied_box_restores_its_last_cursor_so_none_is_reused() {
    let mut saved = MailboxCore::new(ROOMY);
    saved.publish(dev(3), key_of(dev(3)));
    for n in 1..=2 {
        saved
            .deposit(dev(3), env(dev(1), dev(3), n, None, 8), Instant(100))
            .unwrap();
    }
    saved.ack(dev(3), Cursor(2));
    let mut restored = MailboxCore::new(ROOMY);
    restored.restore(
        dev(3),
        key_of(dev(3)),
        saved.last(dev(3)).unwrap(),
        Vec::new(),
    );
    let next = restored.deposit(dev(3), env(dev(1), dev(3), 7, None, 8), Instant(100));
    assert_eq!(next.unwrap().pointer.cursor, Cursor(3));
}

#[test]
fn a_held_item_survives_its_encoding() {
    use citadel_multipath::path::Held;
    use citadel_multipath::server::Expired;
    let receipt = Held::Expired(Expired {
        id: citadel_multipath::MessageId([4; 16]),
        from_device: dev(1),
        to_device: dev(2),
    });
    for held in [Held::Envelope(env(dev(1), dev(2), 4, None, 8)), receipt] {
        assert_eq!(Held::decode(&held.encode()), Ok(held));
    }
    assert!(Held::decode(&[0xff]).is_err());
}
