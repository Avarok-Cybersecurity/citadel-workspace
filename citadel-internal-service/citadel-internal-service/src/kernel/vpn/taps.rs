//! Each connection's VPN datagrams, its server's and its peers', taken from its UDP channel the
//! moment the channel arrives (docs/plans/vpn/02 §2.1): media splits a peer's channel for a call,
//! and a split drops them.
//! The newest pair waits here for a tunnel; a tunnel that took an end's pair follows the newer
//! ones a path recovery restores. A tunnel can end and its connection live on (paused, turned off
//! and on, asked again), so the newest pair can be taken up [`again`](Taps::again). Generic over the pair so its rules are tested with plain values.

use std::collections::HashMap;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

use super::other_end::OtherEnd;

struct Tap<T> {
    /// The newest pair no tunnel took.
    waiting: Option<T>,
    /// The tunnel following this end's pairs.
    follower: Option<UnboundedSender<T>>,
    /// The newest pair, taken or not.
    newest: T,
}

pub(crate) struct Taps<T> {
    ends: HashMap<OtherEnd, Tap<T>>,
    /// Told of each pair left waiting: an exit takes its clients this way.
    arrivals: Option<UnboundedSender<OtherEnd>>,
}

impl<T> Default for Taps<T> {
    fn default() -> Self {
        Self {
            ends: HashMap::new(),
            arrivals: None,
        }
    }
}

impl<T: Clone> Taps<T> {
    /// `end`'s newest pair: to the tunnel following it, or, with none (or one that ended), kept
    /// for the next. An older waiting pair is dropped: its channel was replaced.
    pub(crate) fn put(&mut self, end: OtherEnd, pair: T) {
        let tap = self.ends.entry(end).or_insert(Tap {
            waiting: None,
            follower: None,
            newest: pair.clone(),
        });
        tap.newest = pair.clone();
        let pair = match tap.follower.take() {
            Some(follower) => match follower.send(pair) {
                Ok(()) => {
                    tap.follower = Some(follower);
                    return;
                }
                Err(returned) => returned.0,
            },
            None => pair,
        };
        tap.waiting = Some(pair);
        if let Some(arrivals) = &self.arrivals {
            if arrivals.send(end).is_err() {
                self.arrivals = None;
            }
        }
    }

    /// Each end whose pair waits, those waiting now first. A second call replaces the first.
    #[cfg_attr(not(any(test, feature = "test-seams", unix)), allow(dead_code))]
    pub(crate) fn arrivals(&mut self) -> UnboundedReceiver<OtherEnd> {
        let (tx, rx) = unbounded_channel();
        for (end, tap) in &self.ends {
            if tap.waiting.is_some() {
                let _ = tx.send(*end);
            }
        }
        self.arrivals = Some(tx);
        rx
    }

    /// The pair waiting for `end`, and the newer ones as they come; `None` with none waiting.
    /// A second tunnel on the same end replaces the first's following.
    // The tunnel driver takes it (lane vpn-sdk a2); until then only the test seam does.
    #[cfg_attr(not(any(test, feature = "test-seams")), allow(dead_code))]
    pub(crate) fn follow(&mut self, end: OtherEnd) -> Option<(T, UnboundedReceiver<T>)> {
        let tap = self.ends.get_mut(&end)?;
        let pair = tap.waiting.take()?;
        let (tx, rx) = unbounded_channel();
        tap.follower = Some(tx);
        Some((pair, rx))
    }

    /// Whether a tunnel or an exit follows `end`'s pairs now.
    pub(crate) fn followed(&self, end: OtherEnd) -> bool {
        let follower = self.ends.get(&end).and_then(|tap| tap.follower.as_ref());
        follower.is_some_and(|follower| !follower.is_closed())
    }

    /// `end`'s newest pair, whoever has it.
    pub(crate) fn newest(&self, end: OtherEnd) -> Option<&T> {
        self.ends.get(&end).map(|tap| &tap.newest)
    }

    /// [`Taps::follow`], or, with the newest pair taken already, that pair again.
    #[cfg_attr(not(unix), allow(dead_code))]
    pub(crate) fn again(&mut self, end: OtherEnd) -> Option<(T, UnboundedReceiver<T>)> {
        if let Some(waiting) = self.follow(end) {
            return Some(waiting);
        }
        let tap = self.ends.get_mut(&end)?;
        let (tx, rx) = unbounded_channel();
        tap.follower = Some(tx);
        Some((tap.newest.clone(), rx))
    }
}

#[cfg(test)]
#[path = "taps_tests.rs"]
mod tests;
