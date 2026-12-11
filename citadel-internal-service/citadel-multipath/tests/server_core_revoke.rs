//! A revoked device's box goes, with everything in it and the quota it held, and nothing more
//! is deposited for it.

mod server;

use citadel_multipath::memory::key_of;
use citadel_multipath::server::{MailboxCore, Quota, StoreError};
use citadel_multipath::{Cid, Cursor, Instant};
use server::{dev, env};

/// Test values: room for exactly two items in all, so freed quota is observable.
const TWO: Quota = Quota {
    device_items: 2,
    device_bytes: 1 << 20,
    total_items: 2,
    total_bytes: 1 << 20,
};

#[test]
fn a_revoked_device_loses_its_box_its_items_and_its_place_in_the_directory() {
    let mut core = MailboxCore::new(TWO);
    core.publish(dev(2), key_of(dev(2)));
    core.publish(dev(3), key_of(dev(3)));
    for n in 1..=2 {
        let to = env(dev(1), dev(2), n, None, 8);
        core.deposit(dev(2), to, Instant(100)).expect("deposit");
    }
    let full = core.deposit(dev(3), env(dev(1), dev(3), 3, None, 8), Instant(100));
    assert!(full.is_err(), "the total is spent");

    assert_eq!(core.revoke(dev(2)), [Cursor(1), Cursor(2)]);
    assert_eq!(core.len(dev(2)), 0);
    assert!(core
        .devices(Cid(dev(2).cid.0))
        .iter()
        .all(|(d, _)| *d != dev(2)));
    let refused = core.deposit(dev(2), env(dev(1), dev(2), 4, None, 8), Instant(100));
    assert_eq!(refused, Err(StoreError::UnknownDevice(dev(2))));
    let freed = core.deposit(dev(3), env(dev(1), dev(3), 3, None, 8), Instant(100));
    assert!(freed.is_ok(), "its items no longer count against the total");
    assert!(
        core.revoke(dev(2)).is_empty(),
        "a second revoke changes nothing"
    );
}

#[test]
fn a_revoked_device_leaves_no_expiry_behind() {
    let mut core = MailboxCore::new(TWO);
    core.publish(dev(1), key_of(dev(1)));
    core.publish(dev(2), key_of(dev(2)));
    core.deposit(dev(2), env(dev(1), dev(2), 1, None, 8), Instant(100))
        .expect("deposit");
    core.revoke(dev(2));
    let after = core.expire(Instant(1_000), Instant(2_000));
    assert!(after.removed.is_empty() && after.expired.is_empty());
    assert_eq!(
        core.len(dev(1)),
        0,
        "no receipt for an item revoked, not expired"
    );
}
