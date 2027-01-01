//! The client's half of `opening` (docs/plans/vpn/04-data-path.md §4.4): `ask` every half second
//! until a `grant` or `refuse` arrives, then every twenty seconds as a keep-alive. No reliable
//! channel: a lost message costs half a second. The exit's half is [`ExitTable::answer`].
//!
//! A changed choice about records is asked for at once and again every half second until a grant
//! of its own round confirms it (19 §19.4). The tunnel stays up meanwhile.
//!
//! [`ExitTable::answer`]: crate::exit::ExitTable::answer

use std::time::Duration;

use crate::frame::{CloseReason, Frame, Grant, RefuseReason};
use crate::offer::Records;
use crate::wish::Wish;

pub const ASK_RETRY: Duration = Duration::from_millis(500);
pub const KEEP_ALIVE: Duration = Duration::from_secs(20);
/// An exit that leaves a changed choice unanswered for this long has stopped answering.
pub const SILENT_AFTER: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OpeningState {
    Asking,
    Granted(Grant),
    Refused(RefuseReason),
    Closed(CloseReason),
}

/// What changed because of a frame.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OpeningEvent {
    /// The first grant, or one that gives other addresses, routes or an other MTU.
    Granted(Grant),
    /// The grant held says something else is kept, as this member allows.
    Records(Records),
    /// A grant says more is kept than this member allows: it is not used, and the opening is over.
    KeepsMore(Records),
    Refused(RefuseReason),
    Closed(CloseReason),
}

/// What the exit keeps of this member, as its last grant said.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Kept {
    pub records: Records,
    /// The member's choice changed since, and the exit has not confirmed it.
    pub waiting: bool,
}

#[derive(Debug)]
pub struct Opening {
    wish: Wish,
    state: OpeningState,
    next_ask: Duration,
    /// Since when the wish is asked for and no grant answered it.
    unanswered: Option<Duration>,
}

impl Opening {
    pub fn new(wish: Wish, now: Duration) -> Self {
        Self {
            wish,
            state: OpeningState::Asking,
            next_ask: now,
            unanswered: Some(now),
        }
    }

    /// Goes on under `grant`, which an opening for `wish` or for an older one came to.
    pub fn resume(wish: Wish, grant: Grant, now: Duration) -> Self {
        let answered = grant.round == wish.ask.round;
        Self {
            wish,
            state: OpeningState::Granted(grant),
            next_ask: now + if answered { KEEP_ALIVE } else { Duration::ZERO },
            unanswered: (!answered).then_some(now),
        }
    }

    pub fn state(&self) -> &OpeningState {
        &self.state
    }

    /// `None` before a grant, and once it is over.
    pub fn kept(&self) -> Option<Kept> {
        match &self.state {
            OpeningState::Granted(held) => Some(Kept {
                records: held.records,
                waiting: self.unanswered.is_some(),
            }),
            _ => None,
        }
    }

    /// The member wants `wish` from now on: asked for at once.
    pub fn change(&mut self, wish: Wish, now: Duration) {
        if wish != self.wish {
            self.wish = wish;
            self.next_ask = now;
            self.unanswered = Some(now);
        }
    }

    /// Whether what this computer sends may go to the exit now. Not after a change that lets
    /// nothing be recorded, or less than the grant held says, before a grant confirms it.
    pub fn may_send(&self) -> bool {
        match &self.state {
            OpeningState::Granted(held) => {
                self.unanswered.is_none()
                    || !self.wish.allows_none() && self.wish.allows(held.records)
            }
            _ => false,
        }
    }

    /// Whether the exit left the change of an open tunnel unanswered for too long.
    pub fn is_silent(&self, now: Duration) -> bool {
        let since = |at: Duration| now.saturating_sub(at) >= SILENT_AFTER;
        matches!(self.state, OpeningState::Granted(_)) && self.unanswered.is_some_and(since)
    }

    /// The `ask` due at `now`, if one is.
    pub fn poll(&mut self, now: Duration) -> Option<Frame> {
        if now < self.next_due()? {
            return None;
        }
        self.next_ask = now
            + match self.unanswered {
                Some(_) => ASK_RETRY,
                None => KEEP_ALIVE,
            };
        Some(Frame::Ask(self.wish.ask))
    }

    /// When [`Self::poll`] next has something to send.
    pub fn next_due(&self) -> Option<Duration> {
        matches!(self.state, OpeningState::Asking | OpeningState::Granted(_))
            .then_some(self.next_ask)
    }

    /// Takes the exit's answer. A data frame, an `ask` or the grant of another round changes
    /// nothing here.
    pub fn on_frame(&mut self, frame: &Frame, now: Duration) -> Option<OpeningEvent> {
        if matches!(self.state, OpeningState::Closed(_)) {
            return None;
        }
        let (state, event) = match frame {
            Frame::Grant(grant) => return self.on_grant(grant, now),
            Frame::Refuse(reason) => (
                OpeningState::Refused(*reason),
                OpeningEvent::Refused(*reason),
            ),
            Frame::Close(reason) => (OpeningState::Closed(*reason), OpeningEvent::Closed(*reason)),
            _ => return None,
        };
        self.state = state;
        Some(event)
    }

    fn on_grant(&mut self, grant: &Grant, now: Duration) -> Option<OpeningEvent> {
        if grant.round != self.wish.ask.round {
            return None;
        }
        if !self.wish.allows(grant.records) {
            self.state = OpeningState::Closed(CloseReason::Stopped);
            return Some(OpeningEvent::KeepsMore(grant.records));
        }
        if self.unanswered.take().is_some() {
            self.next_ask = now + KEEP_ALIVE;
        }
        let held = std::mem::replace(&mut self.state, OpeningState::Granted(grant.clone()));
        match held {
            OpeningState::Granted(held) if held.same_network(grant) => {
                (held.records != grant.records).then_some(OpeningEvent::Records(grant.records))
            }
            _ => Some(OpeningEvent::Granted(grant.clone())),
        }
    }
}
