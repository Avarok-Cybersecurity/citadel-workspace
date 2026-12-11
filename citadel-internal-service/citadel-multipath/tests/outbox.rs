//! The outbox: its acked frontier, total cap and expiry into tombstones.

use citadel_multipath::outbox::{Expiry, Outbox, OutboxEntry, OutboxRefusal};
use citadel_multipath::wire::{Header, Kind, SealedEnvelope};
use citadel_multipath::{Cid, DeviceId, Instant, MessageId, Seq};

const A: DeviceId = DeviceId {
    cid: Cid(1),
    device: [0; 16],
};
const B: DeviceId = DeviceId {
    cid: Cid(2),
    device: [0; 16],
};

fn id(n: u8) -> MessageId {
    MessageId([n; 16])
}

fn env(to: DeviceId, seq: u64, kind: Kind) -> SealedEnvelope {
    let header = Header {
        id: id(seq as u8),
        from_device: A,
        to_device: to,
        seq: Seq(seq),
        kind,
        ttl: None,
    };
    SealedEnvelope { header, ct: vec![] }
}

fn entry(to: DeviceId, seq: u64, expires_at: Option<u64>) -> OutboxEntry {
    let mut tombstone = env(to, seq, Kind::Expired);
    tombstone.header.id = id(200);
    let expiry = expires_at.map(|at| Expiry {
        at: Instant(at),
        tombstone,
    });
    OutboxEntry {
        env: env(to, seq, Kind::Data),
        expiry,
        next_try: Instant(0),
        attempts: 0,
        weight: 10,
    }
}

#[test]
fn an_ack_retires_everything_it_covers_for_that_device_only() {
    let mut outbox = Outbox::new(16, 1 << 20);
    for seq in 1..=3 {
        outbox.insert(entry(B, seq, None)).unwrap();
    }
    outbox.insert(entry(A, 1, None)).unwrap();
    let retired: Vec<u64> = outbox
        .ack(B, Seq(2))
        .iter()
        .map(|e| e.env.header.seq.0)
        .collect();
    assert_eq!(retired, vec![1, 2]);
    assert_eq!(outbox.len(), 2);
}

#[test]
fn nothing_at_or_below_the_acked_frontier_is_ever_pending_again() {
    let mut outbox = Outbox::new(16, 1 << 20);
    outbox.insert(entry(B, 1, None)).unwrap();
    outbox.insert(entry(B, 2, None)).unwrap();
    outbox.ack(B, Seq(2));
    assert!(
        outbox.ack(B, Seq(1)).is_empty(),
        "a stale ack changes nothing"
    );
    assert_eq!(outbox.acked(B), Seq(2), "the frontier did not fall");
    assert_eq!(
        outbox.insert(entry(B, 2, None)),
        Err(OutboxRefusal::BelowFrontier)
    );
    assert!(outbox.is_empty());
}

#[test]
fn the_outbox_cap_is_total_across_devices() {
    let mut outbox = Outbox::new(2, 1 << 20);
    outbox.insert(entry(A, 1, None)).unwrap();
    outbox.insert(entry(B, 1, None)).unwrap();
    assert_eq!(
        outbox.insert(entry(B, 2, None)),
        Err(OutboxRefusal::Full { cap: 2 })
    );
}

#[test]
fn an_expired_entry_becomes_its_tombstone_and_stays_until_acked() {
    let mut outbox = Outbox::new(16, 1 << 20);
    outbox.insert(entry(B, 1, Some(100))).unwrap();
    outbox.insert(entry(B, 2, None)).unwrap();
    assert!(outbox.expire(Instant(99)).is_empty());
    let expired = outbox.expire(Instant(100));
    assert_eq!(expired.len(), 1);
    assert_eq!(expired[0].0, id(1), "reported under the original's id");
    assert_eq!(expired[0].1.env.header.kind, Kind::Expired);
    assert_eq!(
        expired[0].1.env.header.seq,
        Seq(1),
        "same seq: the run stays dense"
    );
    assert_eq!(
        outbox.len(),
        2,
        "not removed: a hole would stall the recipient"
    );
    assert!(outbox.expire(Instant(10_000)).is_empty(), "expires once");
    assert_eq!(outbox.ack(B, Seq(1)).len(), 1);
}

#[test]
fn the_byte_cap_is_total_and_frees_with_acks_and_expiry() {
    let mut outbox = Outbox::new(16, 25);
    outbox.insert(entry(A, 1, None)).unwrap();
    outbox.insert(entry(B, 1, Some(5))).unwrap();
    assert_eq!(
        outbox.room_for(1, 10),
        Err(OutboxRefusal::BytesFull { cap: 25 })
    );
    assert_eq!(
        outbox.insert(entry(B, 2, None)),
        Err(OutboxRefusal::BytesFull { cap: 25 })
    );
    assert_eq!(
        outbox.insert(entry(B, 1, Some(5))),
        Ok(()),
        "the same row again holds no more"
    );
    assert_eq!(outbox.bytes(), 20);
    let _ = outbox.expire(Instant(5));
    assert_eq!(outbox.bytes(), 10, "a tombstone holds no message bytes");
    let _ = outbox.ack(A, Seq(1));
    assert_eq!(outbox.bytes(), 0);
    assert_eq!(outbox.room_for(2, 25), Ok(()));
    assert_eq!(outbox.room_for(17, 0), Err(OutboxRefusal::Full { cap: 16 }));
}

#[test]
fn a_row_round_trips_and_another_version_is_refused() {
    let row = entry(B, 3, Some(7)).to_row();
    assert_eq!(OutboxEntry::from_row(&row), Ok(entry(B, 3, Some(7))));
    let mut other = row.clone();
    other[0] = 9;
    assert!(OutboxEntry::from_row(&other).is_err());
    assert!(OutboxEntry::from_row(&row[..row.len() - 1]).is_err());
}

#[test]
fn an_account_row_round_trips() {
    use citadel_multipath::state::{Account, Version, Versioned};
    let mut account = Account::default();
    account.send_seq.insert((A, B), Seq(4));
    account.delivered.insert((B, A), Seq(2));
    let row = Versioned {
        version: Version(9),
        value: account,
    };
    assert_eq!(Versioned::from_row(&row.to_row()), Ok(row));
}
