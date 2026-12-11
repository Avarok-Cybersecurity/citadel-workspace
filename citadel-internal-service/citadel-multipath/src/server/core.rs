//! The mailbox as plain data: every rule a store enforces, with no I/O and no
//! sharing. The in-memory stores wrap it; a SQL store enforces the same rules
//! inside one transaction and is held to them by the same cases.

use super::mailbox::{Expired, Quota, QuotaKind, StoreError};
use crate::ids::{Cid, Cursor, DeviceId, Instant, MessageId, Pointer};
use crate::path::{Batch, Deposit, DeviceKey, Held};
use crate::wire::SealedEnvelope;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;

mod persist;

struct Item {
    held: Held,
    expires_at: Instant,
    bytes: u64,
}

/// What one `expire` changed, so a persistent store writes exactly that.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Expiry {
    /// A receipt per expired envelope, whether or not its sender has a box.
    pub expired: Vec<Expired>,
    /// Every item removed: envelopes and receipts.
    pub removed: Vec<(DeviceId, Cursor)>,
    /// The receipts left in senders' boxes, at the cursors they were given.
    pub receipts: Vec<(DeviceId, Cursor, Expired, Instant)>,
}

struct Box {
    key: DeviceKey,
    /// The last cursor handed out. Never reused, even after an ack empties
    /// the box: a device remembers its acked cursor across restarts.
    last: u64,
    items: BTreeMap<Cursor, Item>,
    by_id: BTreeMap<MessageId, Cursor>,
    bytes: u64,
}

pub struct MailboxCore {
    quota: Quota,
    boxes: BTreeMap<DeviceId, Box>,
    by_expiry: BTreeSet<(Instant, DeviceId, Cursor)>,
    total_items: u64,
    total_bytes: u64,
}

impl MailboxCore {
    pub fn new(quota: Quota) -> Self {
        Self {
            quota,
            boxes: BTreeMap::new(),
            by_expiry: BTreeSet::new(),
            total_items: 0,
            total_bytes: 0,
        }
    }

    pub fn publish(&mut self, dev: DeviceId, key: DeviceKey) {
        match self.boxes.get_mut(&dev) {
            Some(b) => b.key = key,
            None => {
                self.boxes.insert(
                    dev,
                    Box {
                        key,
                        last: 0,
                        items: BTreeMap::new(),
                        by_id: BTreeMap::new(),
                        bytes: 0,
                    },
                );
            }
        }
    }

    pub fn devices(&self, cid: Cid) -> Vec<(DeviceId, DeviceKey)> {
        self.boxes
            .iter()
            .filter(|(d, _)| d.cid == cid)
            .map(|(d, b)| (*d, b.key.clone()))
            .collect()
    }

    pub fn deposit(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
        expires_at: Instant,
    ) -> Result<Deposit, StoreError> {
        let quota = self.quota;
        let (total_items, total_bytes) = (self.total_items, self.total_bytes);
        let b = self
            .boxes
            .get_mut(&to)
            .ok_or(StoreError::UnknownDevice(to))?;
        if let Some(cursor) = b.by_id.get(&env.header.id) {
            let at = b.items[cursor].expires_at;
            return Ok(deposit(to, *cursor, at));
        }
        let held = Held::Envelope(env);
        let bytes = held.bytes();
        let over = |which, cap| Err(StoreError::OverQuota { which, cap });
        if b.items.len() as u64 >= quota.device_items {
            return over(QuotaKind::DeviceItems, quota.device_items);
        }
        if b.bytes.saturating_add(bytes) > quota.device_bytes {
            return over(QuotaKind::DeviceBytes, quota.device_bytes);
        }
        if total_items >= quota.total_items {
            return over(QuotaKind::TotalItems, quota.total_items);
        }
        if total_bytes.saturating_add(bytes) > quota.total_bytes {
            return over(QuotaKind::TotalBytes, quota.total_bytes);
        }
        let cursor = self.hold(to, held, expires_at).expect("the box exists");
        Ok(deposit(to, cursor, expires_at))
    }

    /// Puts `held` in `dev`'s box at the next cursor, past any quota: the
    /// caller decided it is admitted. `None` if `dev` has no box.
    fn hold(&mut self, dev: DeviceId, held: Held, expires_at: Instant) -> Option<Cursor> {
        let cursor = Cursor(self.boxes.get(&dev)?.last + 1);
        self.insert(dev, cursor, held, expires_at);
        Some(cursor)
    }

    fn insert(&mut self, dev: DeviceId, cursor: Cursor, held: Held, expires_at: Instant) {
        let b = self.boxes.get_mut(&dev).expect("the box exists");
        let bytes = held.bytes();
        b.last = b.last.max(cursor.0);
        if let Held::Envelope(env) = &held {
            b.by_id.insert(env.header.id, cursor);
        }
        b.bytes += bytes;
        b.items.insert(
            cursor,
            Item {
                held,
                expires_at,
                bytes,
            },
        );
        self.by_expiry.insert((expires_at, dev, cursor));
        self.total_items += 1;
        self.total_bytes += bytes;
    }

    pub fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Batch {
        let Some(b) = self.boxes.get(&dev) else {
            return Batch::default();
        };
        Batch(
            b.items
                .range(Cursor(after.0.saturating_add(1))..)
                .take(max as usize)
                .map(|(c, item)| (*c, item.held.clone()))
                .collect(),
        )
    }

    /// Removes `dev`'s items through `up_to`; returns their cursors, so a
    /// persistent store deletes exactly what the rule removed.
    pub fn ack(&mut self, dev: DeviceId, up_to: Cursor) -> Vec<Cursor> {
        let gone: Vec<Cursor> = match self.boxes.get(&dev) {
            Some(b) => b.items.range(..=up_to).map(|(c, _)| *c).collect(),
            None => return Vec::new(),
        };
        for cursor in &gone {
            self.remove(dev, *cursor);
        }
        gone
    }

    /// Removes everything due at `now`. Each expired envelope leaves a
    /// receipt in its sender's box, held until `receipts_until` and admitted
    /// past the quota: the envelope it stands for was counted, and is gone.
    /// A receipt that expires leaves nothing.
    pub fn expire(&mut self, now: Instant, receipts_until: Instant) -> Expiry {
        let due: Vec<(Instant, DeviceId, Cursor)> = self
            .by_expiry
            .iter()
            .take_while(|(at, _, _)| *at <= now)
            .copied()
            .collect();
        let mut out = Expiry::default();
        for (_, dev, cursor) in due {
            let Some(held) = self.remove(dev, cursor) else {
                continue;
            };
            out.removed.push((dev, cursor));
            let Held::Envelope(env) = held else { continue };
            let receipt = Expired {
                id: env.header.id,
                from_device: env.header.from_device,
                to_device: env.header.to_device,
            };
            out.expired.push(receipt);
            let held = Held::Expired(receipt);
            if let Some(at) = self.hold(receipt.from_device, held, receipts_until) {
                out.receipts
                    .push((receipt.from_device, at, receipt, receipts_until));
            }
        }
        out
    }

    /// Items held for `dev`.
    pub fn len(&self, dev: DeviceId) -> usize {
        self.boxes.get(&dev).map_or(0, |b| b.items.len())
    }

    pub fn is_empty(&self) -> bool {
        self.total_items == 0
    }

    fn remove(&mut self, dev: DeviceId, cursor: Cursor) -> Option<Held> {
        let b = self.boxes.get_mut(&dev)?;
        let item = b.items.remove(&cursor)?;
        if let Held::Envelope(env) = &item.held {
            b.by_id.remove(&env.header.id);
        }
        b.bytes -= item.bytes;
        self.by_expiry.remove(&(item.expires_at, dev, cursor));
        self.total_items -= 1;
        self.total_bytes -= item.bytes;
        Some(item.held)
    }
}

fn deposit(device: DeviceId, cursor: Cursor, expires_at: Instant) -> Deposit {
    Deposit {
        pointer: Pointer { device, cursor },
        expires_at,
    }
}
