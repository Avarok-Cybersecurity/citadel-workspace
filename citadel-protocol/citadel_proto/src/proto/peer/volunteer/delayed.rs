//! Sends a control-plane step asked to make later: the volunteer's `Unavailable`, held for its
//! jittered delay so every refusal looks the same from outside (§1.4). Pure: the driver passes
//! the time and sends what is due.

use std::time::Duration;

use citadel_types::proto::volunteer::Outbound;

/// The node's own messages to send, now or once due.
#[derive(Debug, Default)]
pub(crate) struct DelayedSends {
    held: Vec<(Duration, Outbound)>,
}

impl DelayedSends {
    /// Takes `out`, returning what is due at once and holding the rest.
    pub(crate) fn take(&mut self, out: Vec<Outbound>, now: Duration) -> Vec<Outbound> {
        let mut due = Vec::new();
        for o in out {
            match o.delay.is_zero() {
                true => due.push(o),
                false => self.held.push((now + o.delay, o)),
            }
        }
        due
    }

    /// Every held message due by `now`, in the order it falls due.
    pub(crate) fn due(&mut self, now: Duration) -> Vec<Outbound> {
        let (mut due, held): (Vec<_>, Vec<_>) = self.held.drain(..).partition(|(at, _)| *at <= now);
        self.held = held;
        due.sort_by_key(|(at, _)| *at);
        due.into_iter().map(|(_, o)| o).collect()
    }

    /// When the next held message falls due.
    pub(crate) fn next_due(&self) -> Option<Duration> {
        self.held.iter().map(|(at, _)| *at).min()
    }
}
