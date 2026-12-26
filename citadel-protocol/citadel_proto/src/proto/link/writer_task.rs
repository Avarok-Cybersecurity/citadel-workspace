//! A stream's writer on its own task, so writing and reading use two cores.
//!
//! [`super::swap`] ran the writer in the same task as the reader and every packet handler: on a
//! multi-threaded runtime, sealing, decrypting and both socket directions of a session shared one
//! core (proto report #9, bulk report F7). Here the writer runs on a task of its own.
//!
//! The outbound queue outlives the stream: whatever is still queued when a stream ends goes out
//! over the next one. So the task takes the queue's receiver and gives it back when it ends,
//! whether it ends by itself or is [stopped](WriterTask::stop). Stopping is the old "drop the
//! writer future": the write in progress is abandoned at its next await, exactly as dropping the
//! future abandoned it, and the receiver returns to the session.
//!
//! Ordering is unchanged: one writer drains one FIFO queue onto one stream, as before. Only which
//! core runs it changes.
//!
//! A session that ends with a reply [finishes](WriterTask::finish) its writer instead: the writer
//! writes what was queued, then stops. Its deadline is kept on the writer's own task, so it only
//! counts time the writer could have written in. Kept by whoever ended the session, it counted a
//! stall of the runtime too, and a writer that had not been run yet was stopped with the reply
//! still queued: the peer saw the connection end instead of its answer.

use crate::proto::link::journal::WriterJournal;
use crate::proto::misc::panic_future::OwnedTask;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::PrimaryStreamWriter;
use crate::proto::outbound_primary::OutboundPrimaryStreamSender;
use crate::proto::outbound_sender::OutboundPrimaryStreamReceiver;
use crate::proto::packet::HeaderObfuscator;
use crate::proto::session::CitadelSession;
use crate::proto::traffic::meter::StreamMeter;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::{mpsc, oneshot};
use citadel_io::NetworkError;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

/// What the task hands back: the queue, and how the writer ended (`None`: it was stopped).
type Ended = (
    OutboundPrimaryStreamReceiver,
    Option<Result<(), NetworkError>>,
);

/// How the writer is told to stop.
enum Stop {
    /// Now, abandoning the write in progress.
    Now,
    /// Once `flushed` (a barrier queued behind what must go out) is acknowledged, or `grace` after
    /// the writer is first run to see this, whichever is first.
    After {
        flushed: oneshot::Receiver<()>,
        grace: Duration,
    },
}

/// A stream's writer, running on its own task. Resolves when the writer ends by itself.
pub(crate) struct WriterTask<'a> {
    slot: &'a mut OutboundPrimaryStreamReceiver,
    task: Option<OwnedTask<Ended>>,
    stop: Option<oneshot::Sender<Stop>>,
}

impl<'a> WriterTask<'a> {
    /// The writer of `slot`'s queue, writing nothing until it is [restarted](Self::restart).
    pub(crate) fn idle(slot: &'a mut OutboundPrimaryStreamReceiver) -> Self {
        Self {
            slot,
            task: None,
            stop: None,
        }
    }

    /// Whether a writer runs (it may have ended by itself, not yet joined).
    pub(crate) fn is_running(&self) -> bool {
        self.task.is_some()
    }

    /// Starts writing the queue to `writer`: a new path's, once the one before was stopped or
    /// cut, or the stream's first.
    pub(crate) fn restart<R: Ratchet, T: PlatformOps>(
        &mut self,
        writer: PrimaryStreamWriter<T::Stream>,
        obfuscator: HeaderObfuscator,
        meter: StreamMeter,
        journal: Option<WriterJournal>,
    ) {
        debug_assert!(self.task.is_none(), "a writer restarted while one runs");
        let mut outbound = std::mem::replace(self.slot, closed_queue());
        outbound.0.reopen();
        let (stop, stopped) = oneshot::channel::<Stop>();
        let task = spawn_handle!(async move {
            let ended = {
                let write = CitadelSession::<R, T>::write_outbound(
                    &mut outbound,
                    writer,
                    obfuscator,
                    meter,
                    journal,
                );
                citadel_io::tokio::pin!(write);
                citadel_io::tokio::select! {
                    biased;
                    stop = stopped => {
                        if let Ok(Stop::After { flushed, grace }) = stop {
                            // `timeout` polls the write before it reads the clock: after a
                            // stall, what is queued is written before the deadline can pass.
                            let _ = citadel_io::time::timeout(grace, async {
                                citadel_io::tokio::select! {
                                    biased;
                                    _ = flushed => {}
                                    _ = &mut write => {}
                                }
                            })
                            .await;
                        }
                        None
                    }
                    res = &mut write => Some(res),
                }
            };
            (outbound, ended)
        });
        self.task = Some(task);
        self.stop = Some(stop);
    }

    /// Stops the writer, abandoning the write in progress, and gives the queue back.
    pub(crate) async fn stop(&mut self) {
        self.stop_with(Stop::Now).await
    }

    /// Stops the writer once it has written everything `queue` holds now, or `grace` after it is
    /// first run to do so: the bound is for a peer that stopped reading, so it counts only the
    /// writer's own time, not a runtime too busy to run it. Gives the queue back.
    pub(crate) async fn finish(&mut self, queue: &OutboundPrimaryStreamSender, grace: Duration) {
        let (ack, flushed) = oneshot::channel();
        let stop = match queue.send_flush(ack) {
            Ok(()) => Stop::After { flushed, grace },
            Err(_) => Stop::Now,
        };
        self.stop_with(stop).await
    }

    async fn stop_with(&mut self, how: Stop) {
        let _ = self.stop.take().map(|stop| stop.send(how));
        if let Some(task) = self.task.take() {
            let (outbound, _) = Self::joined(task.await);
            *self.slot = outbound;
        }
    }

    /// Stops the writer at a frame boundary (a Migrate's cutover, `super::swap_cut`): it writes
    /// every frame it took, closes its stream (FIN) and gives the queue back. One that does not
    /// get there within `patience`, its path stalled, is stopped where it is; the other end then
    /// asks for what it lacks (a rewind).
    pub(crate) async fn cut(&mut self, queue: &OutboundPrimaryStreamSender, patience: Duration) {
        if !self.is_running() {
            return;
        }
        let (reached, at) = oneshot::channel();
        if queue.send_cutover(reached).is_ok() {
            let _ = citadel_io::time::timeout(patience, &mut *self).await;
        }
        self.stop().await;
        // A cutover not reached is skipped by the next writer: nobody waits on it.
        drop(at);
    }

    fn joined(joined: Result<Ended, citadel_io::tokio::task::JoinError>) -> Ended {
        match joined {
            Ok(ended) => ended,
            Err(err) if err.is_panic() => std::panic::resume_unwind(err.into_panic()),
            Err(err) => (
                closed_queue(),
                Some(Err(NetworkError::msg(format!(
                    "the writer task ended: {err}"
                )))),
            ),
        }
    }
}

impl Future for WriterTask<'_> {
    type Output = Result<(), NetworkError>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        let Some(task) = self.task.as_mut() else {
            return Poll::Pending;
        };
        let joined = std::task::ready!(Pin::new(task).poll(cx));
        self.task = None;
        let (outbound, ended) = Self::joined(joined);
        *self.slot = outbound;
        Poll::Ready(ended.unwrap_or(Ok(())))
    }
}

/// A queue with nothing in it and no sender, held in the session's slot while the task has the
/// real one.
fn closed_queue() -> OutboundPrimaryStreamReceiver {
    OutboundPrimaryStreamReceiver::from(mpsc::unbounded_channel().1)
}

#[cfg(all(test, feature = "multi-threaded", not(target_family = "wasm")))]
#[path = "writer_task_tests.rs"]
mod tests;
