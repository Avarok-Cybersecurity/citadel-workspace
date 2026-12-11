//! What every `Mailbox` must do, whoever keeps it: a server, a tenant's Durable
//! Object, the in-page agent's local store. Each check takes a `Fresh` pair of
//! handles on one empty mailbox and drives them to completion.

use crate::ids::{Cursor, DeviceId, MessageId, Seq, Ttl};
use crate::link::LinkError;
use crate::path::{Batch, Held, Mailbox};
use crate::wire::{Header, Kind, SealedEnvelope};
use alloc::boxed::Box;
use alloc::vec;
use alloc::vec::Vec;

/// One empty mailbox and what the suite needs to know about it. `sender`
/// deposits as `from`; `owner` is the mailbox of `to`, the device it takes and
/// acks as. `advance(ms)` moves the mailbox's clock; `max_ttl_ms` and
/// `device_items` are the limits it was configured with.
pub struct Fresh<M> {
    pub sender: M,
    pub owner: M,
    pub from: DeviceId,
    pub to: DeviceId,
    pub advance: Box<dyn FnMut(u64)>,
    pub max_ttl_ms: u64,
    pub device_items: u64,
}

/// An envelope from `from` to `to`, distinct per `n`.
pub fn envelope(from: DeviceId, to: DeviceId, n: u8, ttl: Option<Ttl>) -> SealedEnvelope {
    SealedEnvelope {
        header: Header {
            id: MessageId([n; 16]),
            from_device: from,
            to_device: to,
            seq: Seq(n as u64),
            kind: Kind::Data,
            ttl,
        },
        ct: vec![n; 8],
    }
}

const ALL: u32 = 1024;

fn envelopes(batch: &Batch) -> Vec<SealedEnvelope> {
    batch
        .0
        .iter()
        .map(|(_, held)| match held {
            Held::Envelope(env) => env.clone(),
            Held::Expired(e) => panic!("an expiry receipt in a recipient's mailbox: {e:?}"),
        })
        .collect()
}

/// Taking never deletes; `ack` removes exactly what it covers; items come out
/// in the order they went in, under increasing cursors.
pub async fn take_then_ack<M: Mailbox>(mut m: Fresh<M>) {
    let sent: Vec<_> = (1..=3).map(|n| envelope(m.from, m.to, n, None)).collect();
    let mut cursors = Vec::new();
    for env in &sent {
        let d = m
            .sender
            .deposit(m.to, env.clone(), None)
            .await
            .expect("deposit");
        assert_eq!(d.pointer.device, m.to, "deposited for another device");
        cursors.push(d.pointer.cursor);
    }
    assert!(
        cursors.windows(2).all(|w| w[0] < w[1]),
        "cursors {cursors:?}"
    );
    let taken = m.owner.take(Cursor(0), ALL).await.expect("take");
    assert_eq!(envelopes(&taken), sent, "taken in deposit order");
    let again = m.owner.take(Cursor(0), ALL).await.expect("take again");
    assert_eq!(again, taken, "a take deleted something");
    m.owner.ack(cursors[1]).await.expect("ack");
    let rest = m.owner.take(Cursor(0), ALL).await.expect("take after ack");
    assert_eq!(
        envelopes(&rest),
        sent[2..],
        "ack removed more or less than it covers"
    );
    m.owner.ack(cursors[2]).await.expect("ack all");
    assert!(m
        .owner
        .take(Cursor(0), ALL)
        .await
        .expect("take")
        .0
        .is_empty());
}

/// The same envelope deposited twice is held once, at the same place.
pub async fn deposit_is_idempotent<M: Mailbox>(mut m: Fresh<M>) {
    let env = envelope(m.from, m.to, 7, None);
    let first = m
        .sender
        .deposit(m.to, env.clone(), None)
        .await
        .expect("deposit");
    let second = m
        .sender
        .deposit(m.to, env, None)
        .await
        .expect("deposit again");
    assert_eq!(first.pointer, second.pointer);
    assert_eq!(m.owner.take(Cursor(0), ALL).await.expect("take").0.len(), 1);
}

/// `after` skips what was already seen and `max` bounds one take.
pub async fn take_pages<M: Mailbox>(mut m: Fresh<M>) {
    let sent: Vec<_> = (1..=5).map(|n| envelope(m.from, m.to, n, None)).collect();
    for env in &sent {
        m.sender
            .deposit(m.to, env.clone(), None)
            .await
            .expect("deposit");
    }
    let mut after = Cursor(0);
    let mut seen = Vec::new();
    loop {
        let page = m.owner.take(after, 2).await.expect("take");
        assert!(page.0.len() <= 2, "a take returned more than max");
        let Some((last, _)) = page.0.last() else {
            break;
        };
        after = *last;
        seen.extend(envelopes(&page));
    }
    assert_eq!(seen, sent, "pages lost, repeated or reordered items");
}

/// A sender's TTL is clamped to the mailbox's cap, and an item is gone once
/// its expiry passes.
pub async fn ttl_is_clamped_and_expires<M: Mailbox>(mut m: Fresh<M>) {
    let over = Some(Ttl(m.max_ttl_ms + 60_000));
    let long = m
        .sender
        .deposit(m.to, envelope(m.from, m.to, 1, over), over)
        .await
        .expect("deposit");
    let capped = m
        .sender
        .deposit(m.to, envelope(m.from, m.to, 2, None), None)
        .await
        .expect("deposit");
    assert_eq!(
        long.expires_at, capped.expires_at,
        "a TTL over the cap was not clamped to it"
    );
    let short = Some(Ttl(10));
    let brief = envelope(m.from, m.to, 3, short);
    m.sender
        .deposit(m.to, brief.clone(), short)
        .await
        .expect("deposit");
    (m.advance)(11);
    let held = envelopes(&m.owner.take(Cursor(0), ALL).await.expect("take"));
    assert!(!held.contains(&brief), "an expired item was still taken");
    assert_eq!(held.len(), 2, "expiry removed an item that had not expired");
}

/// A full mailbox refuses the next deposit, and says it was refused, not down.
pub async fn caps_refuse<M: Mailbox>(mut m: Fresh<M>) {
    assert!(
        m.device_items < 250,
        "the suite numbers envelopes with one byte"
    );
    for n in 1..=m.device_items as u8 {
        m.sender
            .deposit(m.to, envelope(m.from, m.to, n, None), None)
            .await
            .expect("under the cap");
    }
    let over = envelope(m.from, m.to, m.device_items as u8 + 1, None);
    match m.sender.deposit(m.to, over, None).await {
        Err(e) => assert!(!e.is_down(), "a refusal reported as the mailbox being down"),
        Ok(d) => panic!("deposit over the cap was accepted at {d:?}"),
    }
}

/// Every check, each on its own fresh mailbox.
pub async fn full_suite<M: Mailbox>(mut fresh: impl FnMut() -> Fresh<M>) {
    take_then_ack(fresh()).await;
    deposit_is_idempotent(fresh()).await;
    take_pages(fresh()).await;
    ttl_is_clamped_and_expires(fresh()).await;
    caps_refuse(fresh()).await;
}
