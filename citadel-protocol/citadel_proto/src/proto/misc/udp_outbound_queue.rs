//! What a UDP subsystem has yet to send, on its two lanes, and what to do next about it.

use crate::constants::UDP_OUTBOUND_MAX_QUEUED;
use crate::error::NetworkError;
use crate::proto::misc::datagram_backlog::{Backlogs, DatagramLane};
use crate::proto::misc::udp_internal_interface::UdpSink;
use crate::proto::outbound_sender::{UdpQueueItem, UnboundedReceiver};
use bytes::Bytes;
use citadel_io::tokio::sync::mpsc::error::TryRecvError;
use futures::{future::poll_fn, SinkExt};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};

/// What the outbound sealer does next.
pub(super) enum Turn {
    /// The sink takes a datagram of this lane, and there is one.
    Take(DatagramLane),
    /// The sink failed one it had taken before.
    Failed(DatagramLane, NetworkError),
    Flushed(Result<(), NetworkError>),
    /// Another payload was queued.
    Arrived,
    /// Everything is sent and nothing more will come.
    Over,
}

/// Paced payloads that may wait: their senders keep to a rate, and wait for room as well.
const MOST_PACED_QUEUED: usize = 64;

/// What one lane still has to send, in order: sealed first, then not yet.
#[derive(Default)]
pub(super) struct LaneQueue {
    pub(super) sealed: VecDeque<Bytes>,
    pub(super) payloads: VecDeque<UdpQueueItem>,
}

impl LaneQueue {
    fn len(&self) -> usize {
        self.sealed.len() + self.payloads.len()
    }

    fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

pub(super) struct Pending {
    waits: LaneQueue,
    paced: LaneQueue,
    /// The sink may hold something it has not put on the wire.
    pub(super) unflushed: bool,
    pub(super) dropped: Arc<AtomicU64>,
    backlogs: Arc<Backlogs>,
}

impl Pending {
    pub(super) fn new(dropped: Arc<AtomicU64>, backlogs: Arc<Backlogs>) -> Self {
        Self {
            waits: LaneQueue::default(),
            paced: LaneQueue::default(),
            unflushed: false,
            dropped,
            backlogs,
        }
    }

    pub(super) fn lane(&mut self, lane: DatagramLane) -> &mut LaneQueue {
        match lane {
            DatagramLane::Waits => &mut self.waits,
            DatagramLane::Paced => &mut self.paced,
        }
    }

    pub(super) fn push(&mut self, item: UdpQueueItem) {
        let lane = item.lane;
        let most = match lane {
            DatagramLane::Waits => UDP_OUTBOUND_MAX_QUEUED,
            DatagramLane::Paced => MOST_PACED_QUEUED,
        };
        let queue = self.lane(lane);
        queue.payloads.push_back(item);
        if queue.payloads.len() > most {
            queue.payloads.pop_front();
            self.backlogs.of(lane).done(1);
            // Logged once per time the queue fills: a stalled link would fill the log too.
            if self
                .dropped
                .fetch_add(1, Ordering::Relaxed)
                .is_multiple_of(UDP_OUTBOUND_MAX_QUEUED as u64)
            {
                log::warn!(target: "citadel", "UDP outbound queue over budget; dropping the oldest datagrams");
            }
        }
    }

    fn poll_turn<S: UdpSink>(&mut self, sink: &mut S, cx: &mut Context<'_>) -> Poll<Turn> {
        let turn = |lane, ready: Result<(), NetworkError>| match ready {
            Ok(()) => Turn::Take(lane),
            Err(err) => Turn::Failed(lane, err),
        };
        if !self.paced.is_empty() {
            if let Poll::Ready(ready) = sink.poll_paced_ready(cx) {
                return Poll::Ready(turn(DatagramLane::Paced, ready));
            }
        }
        if !self.waits.is_empty() {
            if let Poll::Ready(ready) = sink.poll_ready_unpin(cx) {
                return Poll::Ready(turn(DatagramLane::Waits, ready));
            }
        }
        if self.waits.is_empty() && self.paced.is_empty() && self.unflushed {
            let flushed = std::task::ready!(sink.poll_flush_unpin(cx));
            self.unflushed = false;
            return Poll::Ready(Turn::Flushed(flushed));
        }
        Poll::Pending
    }

    fn is_done(&self) -> bool {
        self.waits.is_empty() && self.paced.is_empty() && !self.unflushed
    }
}

/// What the carrier did not take before it ended is dropped, and counted: the channel's next
/// carrier starts with its room.
impl Drop for Pending {
    fn drop(&mut self) {
        for lane in [DatagramLane::Waits, DatagramLane::Paced] {
            let left = self.lane(lane).len();
            self.backlogs.of(lane).done(left);
            self.dropped.fetch_add(left as u64, Ordering::Relaxed);
        }
    }
}

/// The payloads still to come; `None` once their sender is gone.
pub(super) struct Incoming<'r>(pub(super) Option<&'r mut UnboundedReceiver<UdpQueueItem>>);

impl Incoming<'_> {
    async fn next(&mut self) -> Option<UdpQueueItem> {
        let item = match &mut self.0 {
            Some(receiver) => receiver.recv().await,
            None => None,
        };
        if item.is_none() {
            self.0 = None;
        }
        item
    }

    pub(super) fn take_available(&mut self, pending: &mut Pending) {
        while let Some(receiver) = &mut self.0 {
            match receiver.try_recv() {
                Ok(item) => pending.push(item),
                Err(TryRecvError::Empty) => return,
                Err(TryRecvError::Disconnected) => self.0 = None,
            }
        }
    }

    /// What to do next, once the sink takes something or something arrives.
    pub(super) async fn next_turn<S: UdpSink>(
        &mut self,
        sink: &mut S,
        pending: &mut Pending,
    ) -> Turn {
        if self.0.is_none() && pending.is_done() {
            return Turn::Over;
        }
        let open = self.0.is_some();
        citadel_io::tokio::select! {
            biased;
            turn = poll_fn(|cx| pending.poll_turn(sink, cx)) => return turn,
            item = self.next(), if open => {
                if let Some(item) = item {
                    pending.push(item);
                }
            }
        }
        Turn::Arrived
    }
}

#[cfg(test)]
#[path = "udp_outbound_queue_tests.rs"]
mod tests;
