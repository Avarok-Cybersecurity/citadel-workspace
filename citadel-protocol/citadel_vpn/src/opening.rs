//! The client's half of `opening` (docs/plans/vpn/04-data-path.md §4.4): `ask` every half second
//! until a `grant` or `refuse` arrives, then every twenty seconds as a keep-alive. No reliable
//! channel: a lost message costs half a second. The exit's half is [`ExitTable::answer`].
//!
//! [`ExitTable::answer`]: crate::exit::ExitTable::answer

use std::time::Duration;

use crate::frame::{CloseReason, Frame, Grant, RefuseReason, Want};

pub const ASK_RETRY: Duration = Duration::from_millis(500);
pub const KEEP_ALIVE: Duration = Duration::from_secs(20);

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
    /// The first grant, or one that differs from the last.
    Granted(Grant),
    Refused(RefuseReason),
    Closed(CloseReason),
}

#[derive(Debug)]
pub struct Opening {
    want: Want,
    state: OpeningState,
    next_ask: Duration,
}

impl Opening {
    pub fn new(want: Want, now: Duration) -> Self {
        Self {
            want,
            state: OpeningState::Asking,
            next_ask: now,
        }
    }

    pub fn state(&self) -> &OpeningState {
        &self.state
    }

    /// The `ask` due at `now`, if one is.
    pub fn poll(&mut self, now: Duration) -> Option<Frame> {
        let period = match self.state {
            OpeningState::Asking => ASK_RETRY,
            OpeningState::Granted(_) => KEEP_ALIVE,
            OpeningState::Refused(_) | OpeningState::Closed(_) => return None,
        };
        if now < self.next_ask {
            return None;
        }
        self.next_ask = now + period;
        Some(Frame::Ask(self.want))
    }

    /// When [`Self::poll`] next has something to send.
    pub fn next_due(&self) -> Option<Duration> {
        matches!(self.state, OpeningState::Asking | OpeningState::Granted(_))
            .then_some(self.next_ask)
    }

    /// Takes the exit's answer. A data frame or an `ask` changes nothing here.
    pub fn on_frame(&mut self, frame: &Frame, now: Duration) -> Option<OpeningEvent> {
        if matches!(self.state, OpeningState::Closed(_)) {
            return None;
        }
        let (state, event) = match frame {
            Frame::Grant(grant) => {
                if self.state == OpeningState::Granted(grant.clone()) {
                    return None;
                }
                if self.state == OpeningState::Asking {
                    self.next_ask = now + KEEP_ALIVE;
                }
                (
                    OpeningState::Granted(grant.clone()),
                    OpeningEvent::Granted(grant.clone()),
                )
            }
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
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grant(mtu: u16) -> Grant {
        Grant {
            v4: Some(("10.0.0.2".parse().unwrap(), 24)),
            v6: None,
            resolvers: vec![],
            routes: vec![],
            mtu,
        }
    }

    const T: Duration = Duration::from_secs(1);

    #[test]
    fn asks_every_half_second_until_granted_then_every_twenty() {
        let mut o = Opening::new(Want::Everything, T);
        assert_eq!(o.poll(T), Some(Frame::Ask(Want::Everything)));
        assert_eq!(o.poll(T + Duration::from_millis(499)), None);
        assert!(o.poll(T + ASK_RETRY).is_some());
        let g = Frame::Grant(grant(1280));
        assert_eq!(
            o.on_frame(&g, T + ASK_RETRY),
            Some(OpeningEvent::Granted(grant(1280)))
        );
        assert_eq!(o.on_frame(&g, T + ASK_RETRY), None);
        assert_eq!(o.poll(T + ASK_RETRY * 2), None);
        assert!(o.poll(T + ASK_RETRY + KEEP_ALIVE).is_some());
    }

    #[test]
    fn a_changed_grant_is_reported_and_a_refusal_stops_asking() {
        let mut o = Opening::new(Want::ServedNetworks, T);
        o.on_frame(&Frame::Grant(grant(1280)), T);
        assert!(o.on_frame(&Frame::Grant(grant(1200)), T).is_some());
        let r = Frame::Refuse(RefuseReason::NotOffered);
        assert_eq!(
            o.on_frame(&r, T),
            Some(OpeningEvent::Refused(RefuseReason::NotOffered))
        );
        assert_eq!(o.poll(T + KEEP_ALIVE * 2), None);
        assert_eq!(o.next_due(), None);
    }

    #[test]
    fn nothing_moves_a_closed_opening() {
        let mut o = Opening::new(Want::Everything, T);
        o.on_frame(&Frame::Close(CloseReason::Stopped), T);
        assert_eq!(o.on_frame(&Frame::Grant(grant(1280)), T), None);
        assert_eq!(o.poll(T), None);
    }
}
