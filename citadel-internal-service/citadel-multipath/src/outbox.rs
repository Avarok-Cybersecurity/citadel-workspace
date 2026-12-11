//! The end-to-end outbox (part 2.5): every envelope stays here from send until
//! the recipient DEVICE acknowledges it, whichever path carried it. A link that
//! dies mid-flight loses nothing because nothing was trusted to it (gap 7).

use crate::ids::{DeviceId, Instant, MessageId, Seq};
use crate::wire::SealedEnvelope;
use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

/// When an unacknowledged envelope is sent again. No defaults: the caller
/// states both (PCND).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct RetryPolicy {
    pub first_ms: u64,
    pub max_ms: u64,
}

impl RetryPolicy {
    fn delay(&self, attempts: u32) -> u64 {
        let shift = attempts.saturating_sub(1).min(32);
        self.first_ms.saturating_mul(1u64 << shift).min(self.max_ms)
    }
}

/// When an entry stops being worth delivering, and what replaces it then.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct Expiry {
    #[n(0)]
    pub at: Instant,
    /// A `Kind::Expired` envelope with the same seq and an id of its own,
    /// sealed at send time so expiry never needs the recipient's key again.
    /// Its own id because deposits are idempotent on id: under the original's
    /// it would be taken for the (expired) original and never stored.
    #[n(1)]
    pub tombstone: SealedEnvelope,
}

/// A row as stored: `Instant`s are the caller's clock, so a store that outlives the process
/// needs a clock that does too (wall-clock milliseconds in the agent).
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct OutboxEntry {
    #[n(0)]
    pub env: SealedEnvelope,
    /// `None` when the sender attached no TTL: retried until acknowledged.
    #[n(1)]
    pub expiry: Option<Expiry>,
    #[n(2)]
    pub next_try: Instant,
    #[n(3)]
    pub attempts: u32,
    /// The message bytes this copy holds against the byte cap: its plaintext body's length,
    /// known before any seq is minted. A tombstone holds none.
    #[n(4)]
    pub weight: u64,
}

impl OutboxEntry {
    pub fn key(&self) -> (DeviceId, Seq) {
        (self.env.header.to_device, self.env.header.seq)
    }

    /// The row an `OutboxStore` keeps, behind the wire's version byte.
    pub fn to_row(&self) -> Vec<u8> {
        crate::wire::encode_versioned(self)
    }

    pub fn from_row(row: &[u8]) -> Result<Self, crate::wire::WireError> {
        crate::wire::decode_versioned(row)
    }
}

/// Durable storage for the outbox: one row per entry, never a queue blob (gap 9).
pub trait OutboxStore {
    async fn put(&self, entry: &OutboxEntry) -> Result<(), String>;
    /// Remove every entry to `to` with seq at or below `up_to`, in one operation.
    async fn remove_up_to(&self, to: DeviceId, up_to: Seq) -> Result<(), String>;
    async fn remove(&self, to: DeviceId, seq: Seq) -> Result<(), String>;
    async fn list(&self) -> Result<Vec<OutboxEntry>, String>;
}

#[derive(Debug, PartialEq, Eq)]
pub enum OutboxRefusal {
    /// The total cap is reached. Refused at the door: no seq is minted, so the
    /// stream to every device stays dense.
    Full { cap: usize },
    /// The message bytes held would pass the byte cap. Refused at the door too.
    BytesFull { cap: u64 },
    /// At or below what the device already acknowledged.
    BelowFrontier,
}

/// The in-memory index of the outbox. Pure: the messenger mirrors every change
/// to an `OutboxStore`.
#[derive(Debug)]
pub struct Outbox {
    cap: usize,
    byte_cap: u64,
    bytes: u64,
    entries: BTreeMap<(DeviceId, Seq), OutboxEntry>,
    acked: BTreeMap<DeviceId, Seq>,
}

impl Outbox {
    /// At most `cap` entries holding at most `byte_cap` message bytes. No defaults (PCND).
    pub fn new(cap: usize, byte_cap: u64) -> Self {
        Self {
            cap,
            byte_cap,
            bytes: 0,
            entries: BTreeMap::new(),
            acked: BTreeMap::new(),
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Whether `n` more entries holding `bytes` message bytes fit, and which cap refuses them.
    pub fn room_for(&self, n: usize, bytes: u64) -> Result<(), OutboxRefusal> {
        if self.entries.len() + n > self.cap {
            return Err(OutboxRefusal::Full { cap: self.cap });
        }
        if self.bytes.saturating_add(bytes) > self.byte_cap {
            return Err(OutboxRefusal::BytesFull { cap: self.byte_cap });
        }
        Ok(())
    }

    /// The message bytes held now.
    pub fn bytes(&self) -> u64 {
        self.bytes
    }

    pub fn acked(&self, to: DeviceId) -> Seq {
        self.acked.get(&to).copied().unwrap_or(Seq::NONE)
    }

    pub fn insert(&mut self, entry: OutboxEntry) -> Result<(), OutboxRefusal> {
        let (to, seq) = entry.key();
        if seq <= self.acked(to) {
            return Err(OutboxRefusal::BelowFrontier);
        }
        let replaced = self.entries.get(&(to, seq)).map(|old| old.weight);
        if replaced.is_none() && self.entries.len() >= self.cap {
            return Err(OutboxRefusal::Full { cap: self.cap });
        }
        let bytes = self.bytes - replaced.unwrap_or(0) + entry.weight;
        if bytes > self.byte_cap {
            return Err(OutboxRefusal::BytesFull { cap: self.byte_cap });
        }
        self.bytes = bytes;
        self.entries.insert((to, seq), entry);
        Ok(())
    }

    /// Retire everything to `to` at or below `up_to`. The frontier only rises,
    /// so a stale or replayed ack can never make an acked envelope pending again.
    pub fn ack(&mut self, to: DeviceId, up_to: Seq) -> Vec<OutboxEntry> {
        if up_to <= self.acked(to) {
            return Vec::new();
        }
        self.acked.insert(to, up_to);
        let keys: Vec<_> = self
            .entries
            .range((to, Seq::NONE)..=(to, up_to))
            .map(|(k, _)| *k)
            .collect();
        let retired: Vec<OutboxEntry> = keys
            .into_iter()
            .filter_map(|k| self.entries.remove(&k))
            .collect();
        self.bytes -= retired.iter().map(|e| e.weight).sum::<u64>();
        retired
    }

    /// Replace every entry whose TTL has passed by its tombstone, due now.
    ///
    /// Not removed: removing it would leave a hole in the seq run that the
    /// recipient, which hands up strictly in order, would wait on forever. The
    /// tombstone is retried until acknowledged like any envelope.
    /// Returns each original id with the entry as it now stands.
    pub fn expire(&mut self, now: Instant) -> Vec<(MessageId, OutboxEntry)> {
        let mut expired = Vec::new();
        for entry in self.entries.values_mut() {
            if !entry.expiry.as_ref().is_some_and(|x| x.at <= now) {
                continue;
            }
            if let Some(expiry) = entry.expiry.take() {
                let original = entry.env.header.id;
                entry.env = expiry.tombstone;
                entry.next_try = now;
                entry.attempts = 0;
                self.bytes -= entry.weight;
                entry.weight = 0;
                expired.push((original, entry.clone()));
            }
        }
        expired
    }

    /// Keys of entries due a (re)send at `now`, lowest seq first per device.
    pub fn due(&self, now: Instant) -> Vec<(DeviceId, Seq)> {
        self.entries
            .iter()
            .filter(|(_, e)| e.next_try <= now)
            .map(|(k, _)| *k)
            .collect()
    }

    pub fn get(&self, key: &(DeviceId, Seq)) -> Option<&OutboxEntry> {
        self.entries.get(key)
    }

    /// Record an attempt and schedule the next one.
    pub fn attempted(
        &mut self,
        key: &(DeviceId, Seq),
        now: Instant,
        policy: &RetryPolicy,
    ) -> Option<&OutboxEntry> {
        let entry = self.entries.get_mut(key)?;
        entry.attempts = entry.attempts.saturating_add(1);
        entry.next_try = now.plus(policy.delay(entry.attempts));
        Some(entry)
    }

    /// Make every entry due now: a path just came up.
    pub fn wake_all(&mut self, now: Instant) {
        for entry in self.entries.values_mut() {
            entry.next_try = now;
        }
    }
}
