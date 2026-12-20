//! The frames a session reads, from one path or, during a Migrate, from two (SWAP.md §2).
//!
//! Every stream's reader is a [`MergedReader`]. Until a migrate hands it a new path it passes the
//! stream's frames on as they come. Once one does, it reads both: the old path's frames pass until
//! the session has counted the sender's boundary, the new path's are held meanwhile, and then the
//! new path is read alone (`super::cutover`, pure). The boundary, a rewind and its mark are sealed
//! raw frames on the new path (`reattach::v3::swap_frame`), opened here, below the session. The
//! old path is read to its end after the switch, so it closes with a FIN and not a reset.
//!
//! The count the merge starts from is the session's own: the reader counts each frame as it takes
//! it from here, in the same poll, so when a new path arrives every frame passed on is counted.

use super::journal::LinkLedger;
#[path = "merge_cut.rs"]
mod cut;
use crate::macros::ContextRequirements;
use crate::proto::outbound_primary::OutboundPrimaryStreamSender;
use bytes::BytesMut;
use citadel_io::tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use citadel_link::Clock;
use citadel_negotiation::ports::BoxFuture;
use cut::Migration;
use futures::Stream;
use std::collections::VecDeque;
use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

/// A path's frames, as its reader yields them.
pub(crate) type Frames = Pin<Box<dyn FrameSource>>;

/// A path's frames: `Send` where the session's tasks are.
pub(crate) trait FrameSource:
    Stream<Item = io::Result<BytesMut>> + ContextRequirements
{
}
impl<S: Stream<Item = io::Result<BytesMut>> + ContextRequirements> FrameSource for S {}

/// A migrate's new path, handed to the session's reader: its frames, and what opens and seals
/// the swap frames on it (the resume's ratchet, attempt and `path_nonce`).
pub(crate) struct NewPath<R> {
    pub(crate) frames: Frames,
    pub(crate) ratchet: R,
    pub(crate) attempt: u64,
    pub(crate) path_nonce: [u8; 32],
    /// A client's: told once the server's first swap frame for this migrate opened. The server
    /// writes one only after the migrate committed, so the client's migrate ends there.
    pub(crate) committed: Option<Committed>,
}

pub(crate) type Committed = citadel_io::tokio::sync::oneshot::Sender<Result<(), String>>;

/// What a managed session's merge needs of it.
pub(crate) struct MergeLink {
    pub(crate) clock: Arc<dyn Clock>,
    /// How long the boundary may take to be reached before the merge asks for a rewind.
    pub(crate) seal_deadline: Duration,
    /// How long the old path is read for its end once the merge switched.
    pub(crate) drain_deadline: Duration,
    /// How much of the new path is held while the old one is read up to the boundary.
    pub(crate) max_bytes: usize,
    pub(crate) ledger: Arc<LinkLedger>,
    /// Where a rewind and its answer are queued.
    pub(crate) queue: OutboundPrimaryStreamSender,
    pub(crate) is_client: bool,
    /// A server's: a migrate was admitted and its path is on its way. An old path that ends then
    /// is not the session's end; the new path is waited for, within the seal deadline.
    pub(crate) arriving: Arc<AtomicBool>,
}

pub(crate) struct MergedReader<R> {
    old: Option<Frames>,
    /// How the old path ended, held while a path on its way is waited for.
    ending: Option<io::Error>,
    link: Option<MergeLink>,
    paths: UnboundedReceiver<NewPath<R>>,
    /// A path that arrived before the migrate ahead of it switched: it waits for that switch.
    queued: Option<NewPath<R>>,
    cut: Option<Migration<R>>,
    out: VecDeque<io::Result<BytesMut>>,
    /// The deadline of whatever the merge waits for: a boundary, an arriving path, a drain.
    wait: Option<BoxFuture<'static, ()>>,
    ended: bool,
}

// Nothing in it is pinned in place: the frames and timers are boxed, the ratchet is only read.
impl<R> Unpin for MergedReader<R> {}

impl<R: citadel_crypt::ratchets::Ratchet> MergedReader<R> {
    /// The reader of `old`, which a managed session (`link`) can move to a path sent on the
    /// returned sender.
    pub(crate) fn new(old: Frames, link: Option<MergeLink>) -> (Self, UnboundedSender<NewPath<R>>) {
        let (to, paths) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let reader = Self {
            old: Some(old),
            ending: None,
            link,
            paths,
            queued: None,
            cut: None,
            out: VecDeque::new(),
            wait: None,
            ended: false,
        };
        (reader, to)
    }

    fn sleep(&self, span: impl FnOnce(&MergeLink) -> Duration) -> Option<BoxFuture<'static, ()>> {
        let link = self.link.as_ref()?;
        Some(link.clock.sleep_until(link.clock.now().after(span(link))))
    }

    fn fail(&mut self, why: &'static str) {
        log::warn!(target: "citadel", "The session's paths cannot be merged: {why}");
        self.out.push_back(Err(io::Error::other(why)));
        self.ended = true;
    }

    /// A migrate's new path arrived, and the one before it switched: the merge reads both from
    /// here. Called only with nothing waiting in `out`, so every frame passed on is counted.
    fn migrate(&mut self, path: NewPath<R>) {
        let Some(link) = self.link.as_ref() else {
            return self.fail("a path to migrate to, on an unmanaged session");
        };
        let counted = link.ledger.received();
        let (max_bytes, is_client) = (link.max_bytes, link.is_client);
        if let Some(previous) = self.cut.take() {
            self.old = Some(previous.into_frames());
        }
        self.ending = None;
        self.wait = self.sleep(|link| link.seal_deadline);
        let old_ended = self.old.is_none();
        self.cut = Some(Migration::new(
            path, counted, max_bytes, is_client, old_ended,
        ));
    }

    /// One path, its frames passed on as they come.
    fn poll_one(&mut self, cx: &mut Context<'_>) -> Poll<Option<io::Result<BytesMut>>> {
        if let Some(old) = self.old.as_mut() {
            match old.as_mut().poll_next(cx) {
                Poll::Ready(Some(Ok(frame))) => return Poll::Ready(Some(Ok(frame))),
                Poll::Pending => return Poll::Pending,
                Poll::Ready(end) => {
                    self.old = None;
                    self.ending = end.and_then(Result::err);
                    let arriving = self.link.as_ref().map(|link| &link.arriving);
                    if arriving.is_some_and(|arriving| arriving.load(Ordering::SeqCst)) {
                        log::info!(target: "citadel", "The old path ended with a migrate on its way: waiting for its new path");
                        self.wait = self.sleep(|link| link.seal_deadline);
                    }
                }
            }
        }
        if let Some(wait) = self.wait.as_mut() {
            if wait.as_mut().poll(cx).is_pending() {
                return Poll::Pending;
            }
            self.wait = None;
        }
        self.ended = true;
        Poll::Ready(self.ending.take().map(Err))
    }
}

impl<R: citadel_crypt::ratchets::Ratchet> Stream for MergedReader<R> {
    type Item = io::Result<BytesMut>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        loop {
            if let Some(item) = this.out.pop_front() {
                return Poll::Ready(Some(item));
            }
            if this.ended {
                return Poll::Ready(None);
            }
            if this.queued.is_none() {
                if let Poll::Ready(Some(path)) = this.paths.poll_recv(cx) {
                    this.queued = Some(path);
                }
            }
            if this.cut.as_ref().is_none_or(Migration::switched) {
                if let Some(path) = this.queued.take() {
                    this.migrate(path);
                    continue;
                }
            }
            if this.cut.is_none() {
                return this.poll_one(cx);
            }
            if this.step(cx).is_pending() {
                return Poll::Pending;
            }
        }
    }
}

#[cfg(test)]
#[path = "merge_tests.rs"]
mod tests;
