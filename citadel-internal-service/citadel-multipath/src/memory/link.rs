//! An in-memory link pair whose health and losses the test controls.

use crate::ids::{DeviceId, Instant};
use crate::link::{Frame, FrameLink, LinkError, LinkHealth};
use crate::path::PeerPath;
use alloc::collections::VecDeque;
use alloc::rc::Rc;
use core::cell::RefCell;
use core::future::poll_fn;
use core::task::{Poll, Waker};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MemError {
    Down,
    /// The server refused the operation; the link itself is fine.
    Refused(crate::server::StoreError),
}

impl LinkError for MemError {
    fn is_down(&self) -> bool {
        matches!(self, MemError::Down)
    }
}

#[derive(Default)]
pub(crate) struct Inbox {
    pub(crate) queue: VecDeque<Frame>,
    waker: Option<Waker>,
}

impl Inbox {
    pub(crate) fn push(&mut self, frame: Frame) {
        self.queue.push_back(frame);
        self.wake();
    }

    /// Let a waiting receiver look again: a frame came, or the health changed.
    pub(crate) fn wake(&mut self) {
        if let Some(w) = self.waker.take() {
            w.wake();
        }
    }

    pub(crate) async fn pop(
        cell: &RefCell<Self>,
        carries: impl Fn() -> bool,
    ) -> Result<Frame, MemError> {
        poll_fn(|cx| {
            let mut inbox = cell.borrow_mut();
            if let Some(frame) = inbox.queue.pop_front() {
                return Poll::Ready(Ok(frame));
            }
            if !carries() {
                return Poll::Ready(Err(MemError::Down));
            }
            inbox.waker = Some(cx.waker().clone());
            Poll::Pending
        })
        .await
    }
}

struct Shared {
    ends: [RefCell<Inbox>; 2],
    health: RefCell<LinkHealth>,
}

pub fn carries(health: LinkHealth) -> bool {
    !matches!(health, LinkHealth::Down { .. })
}

/// One end of an in-memory link. As a `PeerPath`, `device()` is the device at
/// the OTHER end.
pub struct MemLink {
    shared: Rc<Shared>,
    end: usize,
    remote: DeviceId,
}

/// The test's hand on a link pair.
#[derive(Clone)]
pub struct LinkControl {
    shared: Rc<Shared>,
}

/// A link between devices `a` and `b`, up. Returns (a's end, b's end, control).
pub fn pair(a: DeviceId, b: DeviceId) -> (MemLink, MemLink, LinkControl) {
    let shared = Rc::new(Shared {
        ends: [RefCell::default(), RefCell::default()],
        health: RefCell::new(LinkHealth::Up { rtt_ms: 1 }),
    });
    let at_a = MemLink {
        shared: shared.clone(),
        end: 0,
        remote: b,
    };
    let at_b = MemLink {
        shared: shared.clone(),
        end: 1,
        remote: a,
    };
    (at_a, at_b, LinkControl { shared })
}

impl LinkControl {
    pub fn set_health(&self, health: LinkHealth) {
        *self.shared.health.borrow_mut() = health;
        for end in &self.shared.ends {
            end.borrow_mut().wake();
        }
    }

    /// The link dies: everything in flight is lost with it.
    pub fn go_down(&self, at: Instant) {
        self.set_health(LinkHealth::Down { since: at });
        self.lose_in_flight();
    }

    pub fn lose_in_flight(&self) {
        for end in &self.shared.ends {
            end.borrow_mut().queue.clear();
        }
    }

    pub fn in_flight(&self) -> usize {
        self.shared
            .ends
            .iter()
            .map(|e| e.borrow().queue.len())
            .sum()
    }
}

impl MemLink {
    /// The next frame already here, without waiting.
    pub fn try_recv(&mut self) -> Option<Frame> {
        self.shared.ends[self.end].borrow_mut().queue.pop_front()
    }
}

impl FrameLink for MemLink {
    type Error = MemError;

    async fn send(&mut self, frame: Frame) -> Result<(), MemError> {
        if !carries(self.health()) {
            return Err(MemError::Down);
        }
        self.shared.ends[1 - self.end].borrow_mut().push(frame);
        Ok(())
    }

    async fn recv(&mut self) -> Result<Frame, MemError> {
        let shared = self.shared.clone();
        Inbox::pop(&self.shared.ends[self.end], move || {
            carries(*shared.health.borrow())
        })
        .await
    }

    fn health(&self) -> LinkHealth {
        *self.shared.health.borrow()
    }
}

impl PeerPath for MemLink {
    fn device(&self) -> DeviceId {
        self.remote
    }
}
