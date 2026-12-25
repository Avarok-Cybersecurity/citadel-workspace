//! Each peer connection's VPN datagrams, taken from its UDP channel the moment the channel
//! arrives (docs/plans/vpn/02 §2.1): media splits the channel for a call, and a split drops them.
//! The newest pair waits here for a tunnel; a tunnel that took a peer's pair follows the newer
//! ones a path recovery restores. Generic over the pair so its rules are tested with plain values.

use std::collections::HashMap;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

struct Tap<T> {
    /// The newest pair no tunnel took.
    waiting: Option<T>,
    /// The tunnel following this peer's pairs.
    follower: Option<UnboundedSender<T>>,
}

pub(crate) struct Taps<T> {
    peers: HashMap<u64, Tap<T>>,
    /// Told the peer of each pair left waiting: an exit takes its clients this way.
    arrivals: Option<UnboundedSender<u64>>,
}

impl<T> Default for Taps<T> {
    fn default() -> Self {
        Self {
            peers: HashMap::new(),
            arrivals: None,
        }
    }
}

impl<T> Taps<T> {
    /// `peer`'s newest pair: to the tunnel following it, or, with none (or one that ended), kept
    /// for the next. An older waiting pair is dropped: its channel was replaced.
    pub(crate) fn put(&mut self, peer: u64, pair: T) {
        let tap = self.peers.entry(peer).or_insert(Tap {
            waiting: None,
            follower: None,
        });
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
            if arrivals.send(peer).is_err() {
                self.arrivals = None;
            }
        }
    }

    /// Each peer whose pair waits, those waiting now first. A second call replaces the first.
    #[cfg_attr(not(any(test, feature = "test-seams", unix)), allow(dead_code))]
    pub(crate) fn arrivals(&mut self) -> UnboundedReceiver<u64> {
        let (tx, rx) = unbounded_channel();
        for (peer, tap) in &self.peers {
            if tap.waiting.is_some() {
                let _ = tx.send(*peer);
            }
        }
        self.arrivals = Some(tx);
        rx
    }

    /// The pair waiting for `peer`, and the newer ones as they come; `None` with none waiting.
    /// A second tunnel on the same peer replaces the first's following.
    // The tunnel driver takes it (lane vpn-sdk a2); until then only the test seam does.
    #[cfg_attr(not(any(test, feature = "test-seams")), allow(dead_code))]
    pub(crate) fn follow(&mut self, peer: u64) -> Option<(T, UnboundedReceiver<T>)> {
        let tap = self.peers.get_mut(&peer)?;
        let pair = tap.waiting.take()?;
        let (tx, rx) = unbounded_channel();
        tap.follower = Some(tx);
        Some((pair, rx))
    }
}

#[cfg(test)]
#[path = "taps_tests.rs"]
mod tests;
