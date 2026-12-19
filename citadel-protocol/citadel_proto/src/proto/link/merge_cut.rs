//! A migrate in the merge: both paths read, the new path's swap frames opened and acted on, and
//! the cutover's decisions (`super::super::cutover`) carried out.

use super::{Committed, Frames, MergedReader, NewPath};
use crate::proto::link::cutover::{Cutover, Out};
use crate::proto::link::reattach::v3::swap_frame::{
    read_swap, seal_swap, Read, SwapBinding, SwapFrame,
};
use crate::proto::link::rewind::Rewind;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use std::task::{Context, Poll};

pub(super) struct Migration<R> {
    new: Frames,
    cutover: Cutover,
    ratchet: R,
    /// The other end's swap frames open under this; this end's are sealed under `mine`.
    peer: SwapBinding,
    mine: SwapBinding,
    old_ended: bool,
    boundary_seen: bool,
    /// Once switched: the old path is read for its end, within the drain deadline.
    draining: bool,
    committed: Option<Committed>,
}

impl<R> Migration<R> {
    pub(super) fn new(
        path: NewPath<R>,
        counted: u64,
        max_bytes: usize,
        is_client: bool,
        old_ended: bool,
    ) -> Self {
        let binding = |from_client| SwapBinding {
            attempt: path.attempt,
            path_nonce: path.path_nonce,
            from_client,
        };
        Self {
            peer: binding(!is_client),
            mine: binding(is_client),
            new: path.frames,
            cutover: Cutover::new(counted, max_bytes),
            ratchet: path.ratchet,
            old_ended,
            boundary_seen: false,
            draining: false,
            committed: path.committed,
        }
    }

    pub(super) fn switched(&self) -> bool {
        self.cutover.switched()
    }

    /// The path read alone since the switch: the old path of a migrate that follows.
    pub(super) fn into_frames(self) -> Frames {
        self.new
    }
}

impl<R: Ratchet> MergedReader<R> {
    /// One step of a migrate: `Ready` once something changed, `Pending` when nothing is ready.
    pub(super) fn step(&mut self, cx: &mut Context<'_>) -> Poll<()> {
        let Some(m) = self.cut.as_mut() else {
            return Poll::Ready(());
        };
        match m.new.as_mut().poll_next(cx) {
            Poll::Ready(Some(Ok(frame))) => {
                self.on_new(frame);
                return Poll::Ready(());
            }
            Poll::Ready(end) => {
                // The path the session moved to ended: so does the session's stream.
                self.old = None;
                if let Some(Err(err)) = end {
                    self.out.push_back(Err(err));
                }
                self.ended = true;
                return Poll::Ready(());
            }
            Poll::Pending => {}
        }
        if let Some(old) = self.old.as_mut() {
            match old.as_mut().poll_next(cx) {
                Poll::Ready(Some(Ok(frame))) => {
                    let outs = m.cutover.old_frame(frame);
                    self.act(outs);
                    return Poll::Ready(());
                }
                Poll::Ready(_) => {
                    self.old = None;
                    self.old_ended();
                    return Poll::Ready(());
                }
                Poll::Pending => {}
            }
        }
        if let Some(wait) = self.wait.as_mut() {
            if wait.as_mut().poll(cx).is_ready() {
                self.wait = None;
                self.timed_out();
                return Poll::Ready(());
            }
        }
        Poll::Pending
    }

    fn on_new(&mut self, frame: BytesMut) {
        let Some(m) = self.cut.as_mut() else {
            return;
        };
        let read = read_swap(&m.ratchet, &m.peer, &frame);
        if let Read::Swap(_) = read {
            if let Some(committed) = m.committed.take() {
                let _ = committed.send(Ok(()));
            }
        }
        let outs = match read {
            Read::Other => m.cutover.new_frame(frame),
            Read::Refused => {
                log::warn!(target: "citadel", "A swap frame on the new path did not open for this migrate: ignored");
                return;
            }
            Read::Swap(SwapFrame::Cutover { sent }) => {
                m.boundary_seen = true;
                let mut outs = m.cutover.boundary(sent);
                let failed = outs.iter().any(|out| matches!(out, Out::Fail(_)));
                if m.old_ended && !m.cutover.switched() && !failed {
                    outs.extend(m.cutover.old_stopped());
                }
                outs
            }
            Read::Swap(SwapFrame::Rewind { after }) => return self.resend_after(after),
            Read::Swap(SwapFrame::Mark { after }) => m.cutover.mark(after),
        };
        self.act(outs);
    }

    /// The old path ended. Short of a boundary already known, it cannot get there: rewind.
    fn old_ended(&mut self) {
        let Some(m) = self.cut.as_mut() else {
            return;
        };
        m.old_ended = true;
        if m.cutover.switched() {
            self.wait = None;
        } else if m.boundary_seen {
            let outs = m.cutover.old_stopped();
            self.act(outs);
        }
    }

    /// Before the switch, the boundary was not reached in time: rewind. After it, the old path
    /// had its time to end: it is let go.
    fn timed_out(&mut self) {
        let Some(m) = self.cut.as_mut() else {
            return;
        };
        if m.cutover.switched() {
            self.old = None;
            return;
        }
        log::warn!(target: "citadel", "The migrate's boundary was not reached within the seal deadline");
        let outs = m.cutover.old_stopped();
        self.act(outs);
    }

    fn act(&mut self, outs: Vec<Out>) {
        for out in outs {
            match out {
                Out::Deliver(frame) => self.out.push_back(Ok(frame)),
                Out::Rewind { after } => self.ask_rewind(after),
                Out::Fail(why) => return self.fail(why),
            }
        }
        let Some(m) = self.cut.as_mut() else {
            return;
        };
        if m.cutover.switched() && !m.draining {
            m.draining = true;
            log::info!(target: "citadel", "The session reads its new path alone now");
            let draining = self.old.is_some();
            self.wait = draining
                .then(|| self.sleep(|link| link.drain_deadline))
                .flatten();
        }
    }

    /// Asks the other end for every frame after `after`, behind a mark.
    fn ask_rewind(&mut self, after: u64) {
        let (Some(m), Some(link)) = (self.cut.as_ref(), self.link.as_ref()) else {
            return;
        };
        log::info!(target: "citadel", "The old path stopped at {after}, short of its boundary: asking for what follows");
        let asked = seal_swap(&m.ratchet, &m.mine, SwapFrame::Rewind { after })
            .ok()
            .is_some_and(|frame| link.queue.send_raw_frame(frame).is_ok());
        if !asked {
            self.fail("a rewind could not be asked for");
        }
    }

    /// The other end asked for every frame after `after`: the writer sends a mark, then them.
    fn resend_after(&mut self, after: u64) {
        let (Some(m), Some(link)) = (self.cut.as_ref(), self.link.as_ref()) else {
            return;
        };
        log::info!(target: "citadel", "The other end asked for every frame after {after}: sending them again");
        let queued = seal_swap(&m.ratchet, &m.mine, SwapFrame::Mark { after })
            .ok()
            .map(|mark| Rewind::new(mark, after, link.ledger.clone()))
            .is_some_and(|rewind| link.queue.send_rewind(rewind).is_ok());
        if !queued {
            self.fail("a rewind could not be answered");
        }
    }
}
