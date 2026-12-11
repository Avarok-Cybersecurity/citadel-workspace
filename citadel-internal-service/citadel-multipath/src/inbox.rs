//! Receiving: dedupe and strict ordering by `seq`, per sender device.
//!
//! A message is handed up only when every seq below it has been, and never
//! twice in one process. Across a restart it may be handed again until the
//! caller commits it: the durable frontier moves only on `commit`, and the ack
//! that lets the sender forget a message is sent only after that. So the
//! hand-off is at-least-once and the `MessageId` lets the caller's store make
//! it idempotent, while nothing is ever acknowledged that was not kept.

use crate::ids::{DeviceId, MessageId, Seq};
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Received {
    pub from: DeviceId,
    pub id: MessageId,
    pub seq: Seq,
    pub body: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Accepted {
    /// These are now in order, lowest first: hand them up. Empty when only
    /// tombstones were passed.
    Deliver(Vec<Received>),
    /// Waiting for a lower seq.
    Held,
    /// Seen before. The sender has not seen our ack: ack again.
    Duplicate,
}

#[derive(Debug, PartialEq, Eq)]
pub enum InboxRefusal {
    /// Two different messages arrived with the same seq: the sender broke the stream.
    SeqReused { seq: Seq },
    /// Too much is held behind gaps. Not acknowledged, so the sender retries.
    Full { cap: usize },
}

/// A message body, or `None` for a tombstone: a seq whose message expired at
/// the sender. A tombstone fills its place in the order and is never handed up.
pub type Body = Option<Vec<u8>>;

#[derive(Debug, Default)]
struct Stream {
    handed: Seq,
    committed: Seq,
    held: BTreeMap<Seq, (MessageId, Body)>,
    /// Tombstoned seqs passed but not yet committed.
    tombs: BTreeSet<Seq>,
}

impl Stream {
    /// Pass `seq`: hand it up, or note it as a tombstone.
    fn pass(
        &mut self,
        from: DeviceId,
        seq: Seq,
        id: MessageId,
        body: Body,
        out: &mut Vec<Received>,
    ) {
        self.handed = seq;
        match body {
            Some(body) => out.push(Received {
                from,
                id,
                seq,
                body,
            }),
            None => {
                self.tombs.insert(seq);
            }
        }
    }

    /// Carry the committed frontier over tombstones directly above it: nothing
    /// in them waits on the caller.
    fn absorb_tombs(&mut self) {
        while self.tombs.remove(&self.committed.next()) {
            self.committed = self.committed.next();
        }
    }
}

#[derive(Debug)]
pub struct Inbox {
    cap: usize,
    held_total: usize,
    streams: BTreeMap<DeviceId, Stream>,
}

impl Inbox {
    /// `frontiers` is the durable delivered frontier per sender device.
    pub fn new(cap: usize, frontiers: impl IntoIterator<Item = (DeviceId, Seq)>) -> Self {
        let streams = frontiers
            .into_iter()
            .map(|(from, seq)| {
                (
                    from,
                    Stream {
                        handed: seq,
                        committed: seq,
                        ..Stream::default()
                    },
                )
            })
            .collect();
        Self {
            cap,
            held_total: 0,
            streams,
        }
    }

    pub fn committed(&self, from: DeviceId) -> Seq {
        self.streams.get(&from).map_or(Seq::NONE, |s| s.committed)
    }

    pub fn accept(
        &mut self,
        from: DeviceId,
        seq: Seq,
        id: MessageId,
        body: Body,
    ) -> Result<Accepted, InboxRefusal> {
        let stream = self.streams.entry(from).or_default();
        if seq <= stream.handed {
            return Ok(Accepted::Duplicate);
        }
        if let Some((held_id, held_body)) = stream.held.get(&seq) {
            // A tombstone and its message share a seq under different ids;
            // whichever came first stands. Two different messages may not.
            let tombstone_pair = held_body.is_none() || body.is_none();
            return if *held_id == id || tombstone_pair {
                Ok(Accepted::Duplicate)
            } else {
                Err(InboxRefusal::SeqReused { seq })
            };
        }
        if seq != stream.handed.next() {
            if self.held_total >= self.cap {
                return Err(InboxRefusal::Full { cap: self.cap });
            }
            stream.held.insert(seq, (id, body));
            self.held_total += 1;
            return Ok(Accepted::Held);
        }
        let mut out = Vec::new();
        stream.pass(from, seq, id, body, &mut out);
        while let Some((id, body)) = stream.held.remove(&stream.handed.next()) {
            self.held_total -= 1;
            stream.pass(from, stream.handed.next(), id, body, &mut out);
        }
        Ok(Accepted::Deliver(out))
    }

    /// The caller has kept everything from `from` up to `up_to`. Returns the
    /// new committed frontier, which never passes what was handed up, never
    /// moves down, and steps over tombstones directly above it.
    pub fn commit(&mut self, from: DeviceId, up_to: Seq) -> Seq {
        let stream = self.streams.entry(from).or_default();
        let target = up_to.min(stream.handed);
        if target > stream.committed {
            stream.committed = target;
        }
        stream.tombs.retain(|t| *t > stream.committed);
        stream.absorb_tombs();
        stream.committed
    }
}
