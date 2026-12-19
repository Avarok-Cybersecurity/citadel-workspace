//! The receiver's side of a Migrate cutover (SWAP.md §2), pure: which frames, from which path, the
//! session reads next. No I/O, no keys, no clock; its caller reads both paths and feeds them in.
//!
//! The sender stops its old path at a frame boundary `B`, its count of frames sent, and announces
//! `B` first on the new path. The caller hands `B` in only once it has checked it against its
//! authenticated copy ([`Cutover::boundary`]); an unverified one is never handed in, so it cannot
//! steer the merge. Until the session has counted `B` frames, old-path frames pass and new-path
//! frames are held, at most `max_bytes` of them; then the held ones pass, and the new path is read.
//!
//! When the old path cannot get there (it ended, the wait passed its deadline, or the held frames
//! passed their bound), the merger asks the sender to rewind: drop what it held, skip the new
//! path's frames up to the sender's mark, and read from the mark, where the sender sends again
//! everything after the count the session reached. A boundary that comes again, or late, changes
//! nothing.

use bytes::BytesMut;

/// What the session does next.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Out {
    /// Read this frame.
    Deliver(BytesMut),
    /// Ask the sender for everything after `after`, behind a mark.
    Rewind { after: u64 },
    /// The sender broke the cutover's rules: the path is not to be trusted.
    Fail(&'static str),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Old,
    New,
    Rewinding { after: u64 },
}

pub(crate) struct Cutover {
    counted: u64,
    boundary: Option<u64>,
    held: Vec<BytesMut>,
    held_bytes: usize,
    max_bytes: usize,
    phase: Phase,
}

impl Cutover {
    /// A cutover for a session that has counted `counted` frames, holding at most `max_bytes`.
    pub(crate) fn new(counted: u64, max_bytes: usize) -> Self {
        Self {
            counted,
            boundary: None,
            held: Vec::new(),
            held_bytes: 0,
            max_bytes,
            phase: Phase::Old,
        }
    }

    /// Whether the session reads the new path alone now.
    pub(crate) fn switched(&self) -> bool {
        self.phase == Phase::New
    }

    pub(crate) fn old_frame(&mut self, frame: BytesMut) -> Vec<Out> {
        if self.phase != Phase::Old {
            return Vec::new();
        }
        if self.boundary.is_some_and(|b| self.counted >= b) {
            return vec![Out::Fail("a frame on the old path past its boundary")];
        }
        self.counted += 1;
        let mut out = vec![Out::Deliver(frame)];
        out.extend(self.switch_if_due());
        out
    }

    /// The sender's boundary, already checked against its authenticated copy.
    pub(crate) fn boundary(&mut self, b: u64) -> Vec<Out> {
        if self.phase != Phase::Old || self.boundary.is_some() {
            return Vec::new();
        }
        if b < self.counted {
            return vec![Out::Fail("a boundary behind what the old path carried")];
        }
        self.boundary = Some(b);
        self.switch_if_due()
    }

    /// A frame of the session on the new path.
    pub(crate) fn new_frame(&mut self, frame: BytesMut) -> Vec<Out> {
        match self.phase {
            Phase::Old => {
                self.held_bytes += frame.len();
                self.held.push(frame);
                if self.held_bytes > self.max_bytes {
                    return self.rewind();
                }
                Vec::new()
            }
            Phase::New => vec![Out::Deliver(frame)],
            Phase::Rewinding { .. } => Vec::new(),
        }
    }

    /// The sender's mark: what follows it on the new path starts after the count `after`.
    pub(crate) fn mark(&mut self, after: u64) -> Vec<Out> {
        match self.phase {
            Phase::Rewinding { after: asked } if asked == after => {
                self.phase = Phase::New;
                Vec::new()
            }
            _ => vec![Out::Fail("a mark the session did not ask for")],
        }
    }

    /// The old path ended, or the wait for the boundary passed its deadline.
    pub(crate) fn old_stopped(&mut self) -> Vec<Out> {
        if self.phase != Phase::Old {
            return Vec::new();
        }
        self.rewind()
    }

    fn switch_if_due(&mut self) -> Vec<Out> {
        if self.boundary != Some(self.counted) {
            return Vec::new();
        }
        self.phase = Phase::New;
        self.held_bytes = 0;
        std::mem::take(&mut self.held)
            .into_iter()
            .map(Out::Deliver)
            .collect()
    }

    fn rewind(&mut self) -> Vec<Out> {
        self.held.clear();
        self.held_bytes = 0;
        let after = self.counted;
        self.phase = Phase::Rewinding { after };
        vec![Out::Rewind { after }]
    }
}

#[cfg(test)]
#[path = "cutover_tests.rs"]
mod tests;
